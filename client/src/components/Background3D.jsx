// client/src/components/Background3D.jsx
// Decorative animated backdrop: drifting aurora glows over a receding 3D grid floor.
// Purely visual (aria-hidden, pointer-events: none); all motion is CSS.
import React from 'react';

export function Background3D() {
  return (
    <div className="bg-scene" aria-hidden="true">
      <div className="bg-aurora bg-aurora-1" />
      <div className="bg-aurora bg-aurora-2" />
      <div className="bg-aurora bg-aurora-3" />
      <div className="bg-grid-floor" />
      <div className="bg-cube bg-cube-1">
        <span /><span /><span /><span /><span /><span />
      </div>
      <div className="bg-cube bg-cube-2">
        <span /><span /><span /><span /><span /><span />
      </div>
    </div>
  );
}
