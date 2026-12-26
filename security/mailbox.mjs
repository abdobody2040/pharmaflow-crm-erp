import assert from "node:assert/strict";
import { createServer } from "node:net";

/** A local mail server for tests. It keeps each mail, so a test can open the link inside. */
export async function openMailbox(port = 0) {
  const mails = [];
  const server = createServer(socket => {
    let body = null;
    let pending = "";
    socket.write("220 test\r\n");
    socket.on("data", chunk => {
      pending += chunk;
      let end;
      while ((end = pending.indexOf("\r\n")) >= 0) {
        const line = pending.slice(0, end);
        pending = pending.slice(end + 2);
        if (body && line !== ".") body.push(line);
        else if (body) {
          mails.push(body);
          body = null;
          socket.write("250 ok\r\n");
        } else if (line === "DATA") {
          body = [];
          socket.write("354 go\r\n");
        } else socket.write(line === "QUIT" ? "221 bye\r\n" : "250 ok\r\n");
      }
    });
    socket.on("error", () => {});
  });
  await new Promise(done => server.listen(port, "127.0.0.1", done));

  return {
    port: server.address().port,
    count: () => mails.length,
    close: () => server.close(),
    /** Waits for mail number `index` (from 0) and returns the token in its link. */
    async linkToken(index) {
      for (let i = 0; i < 50 && mails.length <= index; i++)
        await new Promise(done => setTimeout(done, 100));
      assert.equal(mails.length, index + 1, "exactly one new mail was expected");
      const split = mails[index].indexOf("");
      const lines = mails[index].slice(split + 1);
      const text = /base64/i.test(mails[index].slice(0, split).join("\n"))
        ? Buffer.from(lines.join(""), "base64").toString()
        : lines
            .join("\n")
            .replace(/=\n/g, "")
            .replace(/=([0-9A-F]{2})/g, (_, hex) =>
              String.fromCharCode(parseInt(hex, 16))
            );
      return /#([\w-]{43})/.exec(text)[1];
    },
  };
}
