import { sendQueued } from "./api";
import { queueFor } from "./offline";
import { sendQueue, type SyncResult } from "./queue";
import { ownerOf, readAccount } from "./session";

let running: Promise<SyncResult> | null = null;

/** One run at a time: the screens, the network and the location task all ask for it. */
export function sync(): Promise<SyncResult> {
  running ??= run().finally(() => {
    running = null;
  });
  return running;
}

async function run(): Promise<SyncResult> {
  const account = await readAccount();
  if (!account) return "signed-out";
  return sendQueue(queueFor(ownerOf(account)), item =>
    sendQueued(account, item)
  );
}
