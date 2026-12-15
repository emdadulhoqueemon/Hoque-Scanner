import { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';

// A tiny hand-off channel between the Home/Tools pages and the Scanner / ID Card
// editors. Files are kept in memory (never uploaded anywhere).
const ImportContext = createContext(null);

export function ImportProvider({ children }) {
  const queueRef = useRef(null);
  const [queueVersion, setQueueVersion] = useState(0);

  /** Put files into the queue for the next editor mount. */
  const queueImport = useCallback((files, opts = {}) => {
    queueRef.current = { files: Array.from(files || []), ...opts };
    setQueueVersion((v) => v + 1);
  }, []);

  /** Take (and clear) the queued files. */
  const consumeImport = useCallback(() => {
    const q = queueRef.current;
    queueRef.current = null;
    return q;
  }, []);

  const value = useMemo(
    () => ({ queueImport, consumeImport, queueVersion, hasQueued: Boolean(queueRef.current) }),
    [queueImport, consumeImport, queueVersion],
  );

  return <ImportContext.Provider value={value}>{children}</ImportContext.Provider>;
}

export function useImportQueue() {
  const ctx = useContext(ImportContext);
  if (!ctx) throw new Error('useImportQueue must be used inside ImportProvider');
  return ctx;
}
