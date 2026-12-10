import { useCallback, useState } from 'react'
import { loadDepth, saveDepth, type ClaimDepth } from '@/lib/claim-depth'

/** Maximum number of main claims per paper, remembered across visits. */
export function useClaimDepth() {
  const [depth, setDepth] = useState<ClaimDepth>(loadDepth)
  const update = useCallback((next: ClaimDepth) => {
    setDepth(next)
    saveDepth(next)
  }, [])
  return [depth, update] as const
}
