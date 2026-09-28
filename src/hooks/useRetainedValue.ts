import { useEffect, useState } from 'react';

/**
 * Returns `value`, or the last non-null value it had. Lets a closing panel keep
 * showing its content while it animates out after the selection was cleared.
 */
export function useRetainedValue<T>(value: T | null): T | null {
  const [retained, setRetained] = useState(value);
  useEffect(() => {
    if (value !== null) setRetained(value);
  }, [value]);
  return value ?? retained;
}
