import { AsyncLocalStorage } from "async_hooks";

/** The integration key behind the current request, when a connected system sent it. */
export const apiKeyRequest = new AsyncLocalStorage<{
  id: string;
  keyPrefix: string;
}>();
