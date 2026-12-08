// Single place for the product name (see AGENTS.md).
// DEFAULT_APP_NAME is also read by vite.config.ts (Node), where import.meta.env does not exist.
export const DEFAULT_APP_NAME = 'LiftLog'
export const APP_NAME: string = import.meta.env?.VITE_APP_NAME ?? DEFAULT_APP_NAME
