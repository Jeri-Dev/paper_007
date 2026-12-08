import { useEffect, useState } from 'react'

const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes('Files') ?? false

/** True while the user is dragging files anywhere over the window. */
export function useFileDrag() {
  const [isDragging, setIsDragging] = useState(false)

  useEffect(() => {
    // dragenter/dragleave fire for every child element, so track nesting depth.
    let depth = 0

    const onEnter = (e: DragEvent) => {
      if (!hasFiles(e)) return
      depth += 1
      setIsDragging(true)
    }
    const onLeave = (e: DragEvent) => {
      if (!hasFiles(e)) return
      depth = Math.max(0, depth - 1)
      if (depth === 0) setIsDragging(false)
    }
    const onEnd = () => {
      depth = 0
      setIsDragging(false)
    }

    window.addEventListener('dragenter', onEnter)
    window.addEventListener('dragleave', onLeave)
    window.addEventListener('drop', onEnd)
    window.addEventListener('dragend', onEnd)
    return () => {
      window.removeEventListener('dragenter', onEnter)
      window.removeEventListener('dragleave', onLeave)
      window.removeEventListener('drop', onEnd)
      window.removeEventListener('dragend', onEnd)
    }
  }, [])

  return isDragging
}
