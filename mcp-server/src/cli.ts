// Bin entrypoint. Parses argv, resolves the source dir, hooks up stdio.
//
// Invocation (in an MCP client config):
//   "command": "npx", "args": ["-y", "@see-what-i-see/mcp-server"]
//   "command": "seewhatisee-mcp", "args": ["--directory", "/some/path"]

import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';

import { createServer, resolveSourceDir } from './server.js';

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  let explicitDir: string | undefined;
  let publishWatch = true;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      printUsage();
      return;
    }
    if (arg === '--directory') {
      explicitDir = argv[++i];
      if (!explicitDir) {
        process.stderr.write('--directory requires a path\n');
        process.exit(2);
      }
      continue;
    }
    if (arg === '--no-lockfiles') {
      publishWatch = false;
      continue;
    }
    process.stderr.write(`Unknown option: ${arg}\n`);
    printUsage();
    process.exit(2);
  }
  const sourceDir = resolveSourceDir({ explicitDir });
  const server = createServer({ sourceDir, publishWatch });
  const transport = new StdioServerTransport();
  await server.connect(transport);

  // The client disconnects by closing our stdin. The SDK doesn't act on that,
  // and a running watch would keep the process alive and the watch showing on
  // the Capture page.
  let closing = false;
  const shutDown = () => {
    if (closing) return;
    closing = true;
    // `setImmediate` lets requests that were already read send their replies,
    // unless they have to wait for something, as a `watch` usually does.
    setImmediate(() => {
      void server.close().finally(() => {
        // Exit only once those replies have been written out.
        process.stdout.write('', () => process.exit(0));
      });
    });
  };
  process.stdin.on('end', shutDown);
  process.stdin.on('close', shutDown);
  // Writing a reply to a client that has gone fails with EPIPE. Without a
  // listener, that would end the process before it removed its watch record.
  process.stdout.on('error', shutDown);
}

function printUsage(): void {
  process.stderr.write(
    `Usage: seewhatisee-mcp [--directory DIR]

Speaks the Model Context Protocol over stdio. Configure an MCP client
to invoke this binary; the client owns its lifecycle.

Options:
  --directory DIR   Source dir holding log.json + captures. Overrides
                    .SeeWhatISee config and the default
                    Downloads/SeeWhatISee in your home directory.
  --no-lockfiles    Don't publish this server's watch in the capture
                    directory, so it neither shows on the extension's
                    Capture page nor takes the slot from another
                    watcher. Same flag, same meaning, as
                    SeeWhatISee.py's.
  --help            Print this message.
`,
  );
}

main().catch((e) => {
  process.stderr.write(`${(e as Error).stack ?? String(e)}\n`);
  process.exit(1);
});
