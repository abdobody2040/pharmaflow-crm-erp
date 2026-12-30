import { randomUUID } from "crypto";
import { createServer } from "http";

type Received = {
  uuid: string;
  submissionUUID: string;
  status: string;
  document: any;
};

const near = (a: number, b: number) => Math.abs(a - b) < 0.000011;

/** The sums the tax authority describes on its "document validation rules" page. */
function wrongSums(document: any) {
  const sum = (pick: (line: any) => number) =>
    document.invoiceLines.reduce(
      (all: number, line: any) => all + pick(line),
      0
    );
  const lineIsRight = (line: any) => {
    const [tax] = line.taxableItems;
    return (
      near(line.salesTotal, line.quantity * line.unitValue.amountEGP) &&
      near(
        line.discount.amount,
        (line.salesTotal * line.discount.rate) / 100
      ) &&
      near(line.netTotal, line.salesTotal - line.discount.amount) &&
      near(tax.amount, (line.netTotal * tax.rate) / 100) &&
      near(line.total, line.netTotal + tax.amount)
    );
  };
  return !(
    document.invoiceLines.every(lineIsRight) &&
    near(
      document.totalSalesAmount,
      sum(line => line.salesTotal)
    ) &&
    near(
      document.netAmount,
      sum(line => line.netTotal)
    ) &&
    near(
      document.totalAmount,
      sum(line => line.total)
    )
  );
}

/** A local stand-in for the tax authority's API. Playwright's server is pointed at it. */
export async function openTaxAuthority(port = 3226) {
  const received: Received[] = [];
  /** Set to refuse documents, or to lose the answer after keeping the document. */
  const behaviour = { refuse: "", loseAnswer: false };
  const server = createServer(async (request, response) => {
    let text = "";
    for await (const chunk of request) text += chunk;
    const answer = (status: number, body: unknown) => {
      response.writeHead(status, { "content-type": "application/json" });
      response.end(JSON.stringify(body));
    };
    const { pathname, searchParams } = new URL(request.url!, "http://local");
    if (pathname === "/connect/token") {
      const [client, secret] = Buffer.from(
        request.headers.authorization!.slice(6),
        "base64"
      )
        .toString()
        .split(":");
      return client === "client" && secret === "right-secret"
        ? answer(200, { access_token: "token", expires_in: 3600 })
        : answer(400, { error: "invalid_client" });
    }
    if (request.headers.authorization !== "Bearer token")
      return answer(401, null);
    const path = pathname.replace("/api/v1.0/", "").split("/");
    const byUuid = (uuid: string) => received.find(row => row.uuid === uuid);
    if (path[0] === "documentsubmissions" && request.method === "POST") {
      const [document] = JSON.parse(text).documents;
      const problem = wrongSums(document)
        ? "Wrong sums"
        : !document.signatures?.[0]?.value
          ? "No signature"
          : behaviour.refuse;
      if (problem)
        return answer(202, {
          submissionUUID: null,
          acceptedDocuments: [],
          rejectedDocuments: [
            {
              internalId: document.internalID,
              error: {
                message: "Validation Error",
                details: [{ message: problem }],
              },
            },
          ],
        });
      const row = {
        uuid: randomUUID(),
        submissionUUID: randomUUID(),
        status: "Submitted",
        document,
      };
      received.push(row);
      if (behaviour.loseAnswer) {
        behaviour.loseAnswer = false;
        return request.socket.destroy();
      }
      return answer(202, {
        submissionUUID: row.submissionUUID,
        acceptedDocuments: [
          { uuid: row.uuid, longId: "LONG", internalId: document.internalID },
        ],
        rejectedDocuments: [],
      });
    }
    if (path[0] === "documentsubmissions")
      return answer(200, {
        documentSummary: received
          .filter(row => row.submissionUUID === path[1])
          .map(row => ({ uuid: row.uuid, longId: "LONG", status: row.status })),
      });
    if (path[1] === "search")
      return answer(200, {
        result: received
          .filter(
            row => row.document.internalID === searchParams.get("internalID")
          )
          .map(row => ({
            uuid: row.uuid,
            submissionUUID: row.submissionUUID,
            longId: "LONG",
            internalId: row.document.internalID,
            dateTimeIssued: row.document.dateTimeIssued,
            total: row.document.totalAmount,
            status: row.status,
          })),
      });
    if (path[1] === "state") {
      byUuid(path[2])!.status = "Cancelled";
      return answer(200, true);
    }
    return answer(200, {
      status: byUuid(path[1])!.status,
      validationResults: { validationSteps: [] },
    });
  });
  await new Promise<void>(done => server.listen(port, "127.0.0.1", done));
  return {
    received,
    behaviour,
    accept: () => received.forEach(row => (row.status = "Valid")),
    close: () => new Promise(done => server.close(done)),
  };
}
