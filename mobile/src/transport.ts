import SuperJSON from "superjson";

export type TrpcEnvelope = {
  result?: { data?: unknown };
  error?: { json?: { message?: string } };
};

/** The server reads SuperJSON's `{ json, meta }` directly, without another wrapper around it. */
export const encodeTrpcInput = (input: unknown) =>
  JSON.stringify(SuperJSON.serialize(input));

export const decodeTrpcResult = <T>(envelope: TrpcEnvelope): T =>
  SuperJSON.deserialize(envelope.result?.data as never) as T;

/** `status` is 0 when no answer came back. */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message);
    this.name = "ApiError";
  }
}
