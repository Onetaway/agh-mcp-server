# @next-ai-drawio/agh-mcp-server

AGH bridge for the [Next AI Draw.io](https://github.com/DayuanJiang/next-ai-draw-io) MCP server
(`@next-ai-drawio/mcp-server` 0.4.15).

- `index.mjs` registers 16 `drawio_*` tools on the AGH `tools` surface.
- Each tool forwards its arguments over stdio JSON-RPC to
  `npx -y @next-ai-drawio/mcp-server@0.4.15`, which owns the diagram state, the live
  browser preview and the saved diagrams and versions.
- `mcp.json` records the same server configuration for standard MCP clients.
- See `SETUP.md` (Chinese) for configuration and first-run steps.

License: Apache-2.0 (see `LICENSE`).
