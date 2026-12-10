import { useCallback, useState } from 'react'
import type { CheckKind } from '@/lib/api'
import { loadChecks, saveChecks } from '@/lib/check-selection'

/** Selected checks, remembered across visits. */
export function useCheckSelection() {
  const [checks, setChecks] = useState<CheckKind[]>(loadChecks)
  const update = useCallback((next: CheckKind[]) => {
    setChecks(next)
    saveChecks(next)
  }, [])
  return [checks, update] as const
}
