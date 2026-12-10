// Spanish dictionary: the English interface text is the key. Each part of the interface keeps its own file.
import { ES_APP } from './es-app'
import { ES_DOSSIER } from './es-dossier'
import { ES_HOWITWORKS } from './es-howitworks'
import { ES_REVIEW } from './es-review'

export const ES: Record<string, string> = { ...ES_APP, ...ES_REVIEW, ...ES_DOSSIER, ...ES_HOWITWORKS }
