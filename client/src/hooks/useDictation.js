// client/src/hooks/useDictation.js
// Speech-to-text through the browser's Web Speech API (Chrome, Edge, Safari).
// No extra dependency: where the API is missing, `supported` is false and the
// toolbar button explains why. Finished phrases are passed to onText; the
// phrase still being heard is exposed as `interim` for display only.
import { useCallback, useEffect, useRef, useState } from 'react';

const ERRORS = {
  'not-allowed': 'Microphone access is blocked for this site.',
  'service-not-allowed': 'Dictation is turned off in this browser.',
  'audio-capture': 'No microphone was found.',
  network: "Dictation couldn't reach the browser's speech service.",
};

function getRecognition() {
  if (typeof window === 'undefined') return null;
  return window.SpeechRecognition || window.webkitSpeechRecognition || null;
}

export function useDictation(onText) {
  const Recognition = getRecognition();
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState('');
  const [error, setError] = useState('');
  const recRef = useRef(null);
  const onTextRef = useRef(onText);
  onTextRef.current = onText;

  const stop = useCallback(() => {
    if (recRef.current) recRef.current.stop();
  }, []);

  const start = useCallback(() => {
    if (!Recognition || recRef.current) return;
    const rec = new Recognition();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = (typeof navigator !== 'undefined' && navigator.language) || 'en-US';
    rec.onresult = (e) => {
      let pending = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const result = e.results[i];
        const phrase = result[0] ? result[0].transcript : '';
        if (result.isFinal) {
          if (phrase.trim()) onTextRef.current(phrase.trim());
        } else {
          pending += phrase;
        }
      }
      setInterim(pending);
    };
    rec.onerror = (e) => {
      if (e.error !== 'no-speech' && e.error !== 'aborted') {
        setError(ERRORS[e.error] || 'Dictation stopped because of an error.');
      }
    };
    rec.onend = () => {
      recRef.current = null;
      setListening(false);
      setInterim('');
    };
    setError('');
    recRef.current = rec;
    try {
      rec.start();
      setListening(true);
    } catch {
      recRef.current = null;
      setError('Dictation could not start.');
    }
  }, [Recognition]);

  // Never keep the microphone open after the editor goes away
  useEffect(
    () => () => {
      if (recRef.current) recRef.current.abort();
    },
    []
  );

  return { supported: Boolean(Recognition), listening, interim, error, start, stop, clearError: () => setError('') };
}
