export {
  codexExitIsDirect,
  createCodexGuestWatcher,
  isCodexWorkCommand,
  type ExternalGuestResult as CodexGuestResult,
} from './external-guest.ts'

export type CodexGuestRequest = { key: string; startedAt: number }
