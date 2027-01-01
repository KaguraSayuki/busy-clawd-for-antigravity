// Regenerate all Antigravity-branded documentation artwork.
import { renderBanner } from './banner.mjs'
import { renderResponse } from './response.mjs'
import { renderWardrobe } from './wardrobe.mjs'
import { renderStates } from './states.mjs'
import { renderActions } from './actions.mjs'

await renderBanner()
await renderResponse()
await renderWardrobe()
await renderStates()
await renderActions()
