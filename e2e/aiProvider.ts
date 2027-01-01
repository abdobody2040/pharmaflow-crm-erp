import { createServer } from "http";

/** A local stand-in for a company's private model. Playwright's server is pointed at it. */
export async function openAiProvider(port = 3227) {
  const received: string[] = [];
  const server = createServer(async (request, response) => {
    let text = "";
    for await (const chunk of request) text += chunk;
    const { messages, response_format } = JSON.parse(text);
    const input: string = messages[1].content;
    received.push(input);
    const wants = response_format.json_schema.schema.properties;
    const content = wants.summary
      ? {
          summary: "آخر زيارة كانت عن Cardio مع [P1].",
          talkingPoints: ["اسأل عن نتيجة العينات"],
          questions: ["هل وصلت النشرة؟"],
        }
      : wants.findings
        ? {
            findings: [
              {
                code: "superlative",
                written: "مفيش زيه في البلد",
                why: "ادعاء تفوق بدون دراسة.",
              },
            ],
          }
        : {
            metric: "visits",
            groupBy: "rep",
            from: null,
            to: null,
            accountType: null,
            order: "most",
            limit: null,
          };
    response.writeHead(200, { "content-type": "application/json" });
    response.end(
      JSON.stringify({
        choices: [{ message: { content: JSON.stringify(content) } }],
      })
    );
  });
  await new Promise<void>(done => server.listen(port, "127.0.0.1", done));
  return {
    received,
    close: () => new Promise(done => server.close(done)),
  };
}
