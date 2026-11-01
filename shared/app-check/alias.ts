// Compile-time proof that the app's `@shared` alias resolves (type-checked by app/tsconfig.app.json).
import { MAX_PUSH_PAGES, type PageKind } from '@shared'

export const aliasCheck: { pages: number; kind: PageKind } = { pages: MAX_PUSH_PAGES, kind: 'cards' }
