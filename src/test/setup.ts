import '@testing-library/jest-dom/vitest';
import 'fake-indexeddb/auto';

// jsdom implements neither object-URL function, and downloading a file (the
// safety copy made before a restore) only needs them to exist. They are
// defined once here rather than stubbed per test, because the delayed revoke
// scheduled by downloadBlob can fire after the test that caused it has ended.
if (typeof URL.createObjectURL !== 'function') URL.createObjectURL = () => 'blob:phylla-test';
if (typeof URL.revokeObjectURL !== 'function') URL.revokeObjectURL = () => {};
