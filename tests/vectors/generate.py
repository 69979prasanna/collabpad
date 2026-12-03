"""
Generate tests/vectors/rga_vectors.json: shared CRDT test vectors.

Each vector is an op stream (in delivery order) plus the expected visible text
and node order (tombstones included). The Python engine computes the expected
result; tests/unit/test_vectors.py and the client's Vitest suite assert that
both engines reproduce it, so the engines cannot drift apart unnoticed.

Regenerate only when the RGA rules intentionally change:
    python tests/vectors/generate.py
"""
import json
import os
import random
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "..", "server_py"))

from crdt import CharId, DeletionOp, InsertionOp, Replica, as_char_id  # noqa: E402


def ins(site, clock, after, value):
    return {"id": {"siteId": site, "clock": clock},
            "afterId": {"siteId": after[0], "clock": after[1]}, "value": value}


def dele(site, clock, target):
    return {"type": "delete", "siteId": site, "clock": clock,
            "targetId": {"siteId": target[0], "clock": target[1]}}


def apply_all(ops):
    r = Replica(0)
    for op in ops:
        if op.get("type") == "delete" or "targetId" in op:
            r.apply_delete(DeletionOp(as_char_id(op["targetId"]), op["siteId"], op["clock"]))
        else:
            r.apply_operation(InsertionOp(as_char_id(op["id"]), as_char_id(op["afterId"]), op["value"]))
    order = [[c.id.site_id, c.id.clock] for c in r.sequence.characters()]
    return r.get_text(), order, len(r.pending_operations), len(r.pending_deletions)


def typed(site, text, start_clock=1, after=(0, 0)):
    ops, prev, clock = [], after, start_clock
    for ch in text:
        ops.append(ins(site, clock, prev, ch))
        prev, clock = (site, clock), clock + 1
    return ops


def random_stream(seed, n=250, sites=(3, 5, 7)):
    rnd = random.Random(seed)
    ids, ops = [], []
    clocks = {s: 0 for s in sites}
    for _ in range(n):
        s = rnd.choice(sites)
        if ids and rnd.random() < 0.25:
            t = rnd.choice(ids)
            clocks[s] += 1
            ops.append(dele(s, clocks[s], t))
        else:
            clocks[s] = max(clocks[s] + 1, rnd.choice(list(clocks.values())))
            after = rnd.choice(ids) if ids and rnd.random() < 0.9 else (0, 0)
            cid = (s, clocks[s])
            if cid in ids:
                continue
            ops.append(ins(s, cid[1], after, rnd.choice("abcxyz {}\"\\\n\t")))
            ids.append(cid)
    for i in range(len(ops) - 1):  # mostly-ordered delivery with local swaps
        if rnd.random() < 0.15:
            j = min(len(ops) - 1, i + rnd.randint(1, 8))
            ops[i], ops[j] = ops[j], ops[i]
    return ops + ops[: n // 10]  # plus duplicates


CASES = [
    ("sequential typing", typed(1, "hello")),
    ("typing in the middle of existing text", typed(1, "ac") + [ins(1, 3, (1, 1), "b")]),
    ("concurrent inserts at start: higher (clock, site) goes first",
     [ins(1, 1, (0, 0), "a"), ins(2, 1, (0, 0), "b")]),
    ("concurrent inserts at start, reverse delivery",
     [ins(2, 1, (0, 0), "b"), ins(1, 1, (0, 0), "a")]),
    ("concurrent inserts after the same parent",
     typed(1, "AC") + [ins(2, 3, (1, 1), "x"), ins(3, 3, (1, 1), "y")]),
    ("insert skips a higher-priority sibling subtree",
     typed(1, "P") + [ins(2, 5, (1, 1), "1"), ins(2, 6, (2, 5), "2"), ins(3, 2, (1, 1), "z")]),
    ("child arrives before its parent (pending buffer)",
     [ins(1, 3, (1, 2), "c"), ins(1, 2, (1, 1), "b"), ins(1, 1, (0, 0), "a")]),
    ("duplicate inserts are ignored", typed(1, "ab") + typed(1, "ab")),
    ("delete marks a tombstone", typed(1, "HELLO") + [dele(1, 6, (1, 4)), dele(1, 7, (1, 3))]),
    ("delete arrives before the insert it targets",
     [dele(2, 9, (1, 1)), ins(1, 1, (0, 0), "x"), ins(1, 2, (1, 1), "y")]),
    ("duplicate delete is idempotent", typed(1, "abc") + [dele(1, 4, (1, 2)), dele(1, 4, (1, 2))]),
    ("insert after a deleted character",
     typed(1, "ab") + [dele(1, 3, (1, 1)), ins(2, 4, (1, 1), "Z")]),
    ("special characters", typed(1, "{\"}\\\n\t")),
] + [(f"random concurrent stream seed {s}", random_stream(s)) for s in range(4)]


def main():
    vectors = []
    for name, ops in CASES:
        text, order, pend_ops, pend_dels = apply_all(ops)
        vectors.append({
            "name": name, "ops": ops, "expectedText": text, "expectedOrder": order,
            "expectedPendingOps": pend_ops, "expectedPendingDeletions": pend_dels,
        })
    out = os.path.join(HERE, "rga_vectors.json")
    with open(out, "w", encoding="utf-8", newline="\n") as f:
        json.dump({"version": 1, "vectors": vectors}, f, indent=1, ensure_ascii=True)
        f.write("\n")
    print(f"wrote {len(vectors)} vectors to {out}")


if __name__ == "__main__":
    main()
