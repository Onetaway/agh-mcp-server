// Next AI Draw.io MCP server — AGH bridge
//
// This package bridges the @next-ai-drawio/mcp-server stdio MCP server (see
// mcp.json) to AGH tools. The upstream server owns the diagram state, the live
// preview in the browser, and the saved diagrams and versions on disk; every
// drawio_* tool below forwards its arguments over newline-delimited JSON-RPC
// to that server and returns its text result.
//
// If the server cannot be started (for example npx is unavailable offline),
// each tool returns readable error text instead of throwing.

import { spawn } from "node:child_process"

const MCP_PACKAGE = "@next-ai-drawio/mcp-server"
const MCP_VERSION = "0.4.15"
const DEFAULT_TIMEOUT_MS = 120_000

const Kind = Symbol.for("TypeBox.Kind")

// Minimal TypeBox-shaped builders. Each schema carries the TypeBox.Kind
// symbol that AGH requires on tool parameters, and plain JSON Schema keywords
// (`required`, `additionalProperties`, `enum`, `items`, numeric bounds) so the
// shape declared here is exactly the upstream Zod input schema and can be
// forwarded as-is over JSON-RPC.
const Type = {
    Object: (properties, options = {}) => ({
        [Kind]: "Object",
        type: "object",
        properties,
        ...options,
    }),
    Array: (items, options = {}) => ({
        [Kind]: "Array",
        type: "array",
        items,
        ...options,
    }),
    String: (options = {}) => ({ [Kind]: "String", type: "string", ...options }),
    Number: (options = {}) => ({ [Kind]: "Number", type: "number", ...options }),
    Boolean: (options = {}) => ({ [Kind]: "Boolean", type: "boolean", ...options }),
}

// Build an exact TypeBox object schema from a field map. `required` lists the
// fields the upstream Zod schema marks non-optional; every other field is
// optional. `additionalProperties: false` preserves the upstream closed-object
// contract (calls shaped by the declared schema forward verbatim over JSON-RPC).
function objectSchema(properties, required = []) {
    const options = { additionalProperties: false }
    if (required.length > 0) options.required = required
    return Type.Object(properties, options)
}

// The three page-targeting fields every multi-page-aware upstream tool shares.
// Upstream (source/src/index.ts pageSelectorSchema): page_id and page_name are
// z.string().min(1).optional(), page_index is z.number().int().nonnegative().optional().
const pageSelector = () => ({
    page_id: Type.String({ minLength: 1 }),
    page_name: Type.String({ minLength: 1 }),
    page_index: Type.Number({ type: "integer", minimum: 0 }),
})

// The optional screenshot of create_new_diagram and edit_diagram (z.boolean().optional()).
const screenshotField = () => ({ screenshot: Type.Boolean() })

// diagramTypeSchema upstream: a plain optional string (no enum).
const diagramTypeField = () => Type.String()

function toolMeta({ readOnly = false, destructive = false, openWorld = true } = {}) {
    return {
        isReadOnly: readOnly,
        isDestructive: destructive,
        isConcurrencySafe: false,
        isOpenWorld: openWorld,
    }
}

function textResult(text, isError = false) {
    return isError
        ? { content: [{ type: "text", text }], isError: true }
        : { content: [{ type: "text", text }] }
}

class McpStdioClient {
    constructor(env = {}) {
        this.env = env
        this.child = null
        this.nextId = 1
        this.pending = new Map()
        this.buffer = ""
        this.initialized = false
    }

    ensureStarted() {
        if (this.child) return
        this.child = spawn("npx", ["-y", `${MCP_PACKAGE}@${MCP_VERSION}`], {
            stdio: ["pipe", "pipe", "pipe"],
            env: {
                ...process.env,
                DRAWIO_ALLOW_EMBED: "true",
                BROWSER: "none",
                ...this.env,
            },
            detached: false,
        })
        this.child.on("exit", () => {
            this.child = null
            this.initialized = false
            for (const [, entry] of this.pending) {
                entry.reject(new Error("next-ai-drawio MCP server exited"))
            }
            this.pending.clear()
        })
        this.child.on("error", (err) => {
            for (const [, entry] of this.pending) entry.reject(err)
            this.pending.clear()
            this.child = null
            this.initialized = false
        })
        this.child.stdout.on("data", (chunk) => this.onData(chunk.toString("utf8")))
        this.child.stderr.on("data", () => {})
    }

    onData(text) {
        this.buffer += text
        let idx
        while ((idx = this.buffer.indexOf("\n")) >= 0) {
            const line = this.buffer.slice(0, idx).trim()
            this.buffer = this.buffer.slice(idx + 1)
            if (!line) continue
            let message
            try {
                message = JSON.parse(line)
            } catch {
                continue
            }
            if (message.id !== undefined && this.pending.has(message.id)) {
                const entry = this.pending.get(message.id)
                this.pending.delete(message.id)
                if (message.error) entry.reject(new Error(message.error.message || "MCP error"))
                else entry.resolve(message.result)
            }
        }
    }

    request(method, params = {}, timeoutMs = DEFAULT_TIMEOUT_MS) {
        this.ensureStarted()
        const id = this.nextId++
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                this.pending.delete(id)
                reject(new Error(`next-ai-drawio MCP request timed out: ${method}`))
            }, timeoutMs)
            timer.unref?.()
            this.pending.set(id, {
                resolve: (value) => {
                    clearTimeout(timer)
                    resolve(value)
                },
                reject: (err) => {
                    clearTimeout(timer)
                    reject(err)
                },
            })
            this.child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`)
        })
    }

    notify(method, params = {}) {
        this.ensureStarted()
        this.child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method, params })}\n`)
    }

    async initialize() {
        if (this.initialized) return
        await this.request("initialize", {
            protocolVersion: "2024-11-05",
            capabilities: {},
            clientInfo: { name: "agh-next-ai-drawio", version: "0.4.15" },
        })
        this.notify("notifications/initialized")
        this.initialized = true
    }

    async callTool(name, args) {
        await this.initialize()
        return this.request("tools/call", { name, arguments: args ?? {} })
    }

    close() {
        if (this.child) {
            try {
                this.child.kill()
            } catch {}
            this.child = null
            this.initialized = false
        }
    }
}

function mcpResultToText(result) {
    const parts = Array.isArray(result?.content) ? result.content : []
    const texts = parts
        .filter((p) => p && p.type === "text" && typeof p.text === "string")
        .map((p) => p.text)
    const text = texts.join("\n").trim()
    return text || JSON.stringify(result ?? {})
}

// tool: { mcpName, name, description, parameters, required, readOnly, destructive }
function registerTool(ctx, client, tool) {
    return ctx.tools.register({
        name: tool.name,
        description: tool.description,
        parameters: objectSchema(tool.parameters, tool.required ?? []),
        meta: toolMeta({
            readOnly: Boolean(tool.readOnly),
            destructive: Boolean(tool.destructive),
            openWorld: true,
        }),
        async execute(args) {
            try {
                const result = await client.callTool(tool.mcpName ?? tool.name.replace(/^drawio_/, ""), args ?? {})
                const text = mcpResultToText(result)
                if (!text) return textResult("next-ai-drawio returned no content", true)
                return textResult(text, result?.isError === true)
            } catch (err) {
                return textResult(
                    `next-ai-drawio MCP server unavailable: ${err?.message ?? String(err)}. ` +
                        "Check mcp.json and the SETUP.md steps.",
                    true,
                )
            }
        },
    })
}

// The tools exposed by @next-ai-drawio/mcp-server 0.4.15. `mcpName` is the
// upstream MCP tool name, `parameters`/`required` match that tool's Zod input
// schema field-for-field (optional unless listed in `required`), and the
// argument names are forwarded verbatim over JSON-RPC so upstream validation
// accepts calls shaped by this schema.
const TOOLS = [
    {
        mcpName: "start_session",
        name: "drawio_start_session",
        description:
            "Open the draw.io browser preview and return the drawing guide; pass session_id to continue a saved diagram.",
        readOnly: false,
        parameters: { session_id: Type.String({ pattern: "^mcp-[a-z0-9-]{1,64}$" }) },
        required: [],
    },
    {
        mcpName: "create_new_diagram",
        name: "drawio_create_new_diagram",
        description:
            "Draw a new diagram from mxCell XML, replacing the whole document (the previous state stays in History).",
        readOnly: false,
        parameters: {
            xml: Type.String(),
            type: diagramTypeField(),
            ...screenshotField(),
        },
        required: ["xml"],
    },
    {
        mcpName: "get_diagram",
        name: "drawio_get_diagram",
        description:
            "Return the current diagram XML, including the user's manual edits from the preview.",
        readOnly: true,
        parameters: pageSelector(),
        required: [],
    },
    {
        mcpName: "edit_diagram",
        name: "drawio_edit_diagram",
        description:
            "Add, update or delete diagram cells by id, all or nothing. Optional page selector targets one page.",
        readOnly: false,
        parameters: {
            ...pageSelector(),
            // Upstream operations[] items: `operation` is the only required
            // field; `cell_id` and `new_xml` are z.string().optional() (so a
            // delete without new_xml, or an add/update without cell_id, passes
            // the input check and the server reads the id from new_xml).
            operations: Type.Array(
                objectSchema(
                    {
                        operation: Type.String({ enum: ["update", "add", "delete"] }),
                        cell_id: Type.String(),
                        new_xml: Type.String(),
                    },
                    ["operation"],
                ),
            ),
            ...screenshotField(),
        },
        required: ["operations"],
    },
    {
        mcpName: "get_selection",
        name: "drawio_get_selection",
        description: "Return the shapes currently selected in the draw.io preview.",
        readOnly: true,
        parameters: {},
        required: [],
    },
    {
        mcpName: "screenshot_diagram",
        name: "drawio_screenshot_diagram",
        description: "Return a PNG screenshot of the rendered diagram on a page.",
        readOnly: true,
        parameters: pageSelector(),
        required: [],
    },
    {
        mcpName: "load_diagram",
        name: "drawio_load_diagram",
        description:
            "Open a .drawio or .drawio.svg file from an absolute path, or from inline XML, into the session (one of path or xml).",
        readOnly: false,
        parameters: {
            path: Type.String(),
            xml: Type.String(),
        },
        required: [],
    },
    {
        mcpName: "export_diagram",
        name: "drawio_export_diagram",
        description:
            "Save the diagram as .drawio, .png, .svg or .drawio.svg to a path, or return its content.",
        readOnly: true,
        parameters: {
            ...pageSelector(),
            path: Type.String({ minLength: 1 }),
            format: Type.String({ enum: ["drawio", "png", "svg", "drawio.svg"] }),
            transparent: Type.Boolean(),
        },
        required: ["path"],
    },
    {
        mcpName: "restore_version",
        name: "drawio_restore_version",
        description: "Go back to an earlier version of the diagram; a redo stays possible.",
        readOnly: false,
        parameters: {
            steps_back: Type.Number({ type: "integer", minimum: 1 }),
        },
        required: [],
    },
    {
        mcpName: "list_saved_diagrams",
        name: "drawio_list_saved_diagrams",
        description: "List diagrams saved by earlier sessions, newest first.",
        readOnly: true,
        parameters: {},
        required: [],
    },
    {
        mcpName: "get_drawing_guide",
        name: "drawio_get_drawing_guide",
        description: "Return the drawing rules, optionally for one topic such as sequence or swimlane.",
        readOnly: true,
        parameters: {
            topic: Type.String(),
        },
        required: [],
    },
    {
        mcpName: "get_shape_library",
        name: "drawio_get_shape_library",
        description: "Return the style names of an icon library such as aws4 or kubernetes.",
        readOnly: true,
        parameters: {
            library: Type.String(),
        },
        required: ["library"],
    },
    {
        mcpName: "list_pages",
        name: "drawio_list_pages",
        description: "List the pages (tabs) of the diagram with their ids, names and cell counts.",
        readOnly: true,
        parameters: {},
        required: [],
    },
    {
        mcpName: "add_page",
        name: "drawio_add_page",
        description: "Add a page to the diagram.",
        readOnly: false,
        parameters: {
            name: Type.String(),
            id: Type.String({ minLength: 1 }),
            xml: Type.String(),
            type: diagramTypeField(),
        },
        required: [],
    },
    {
        mcpName: "rename_page",
        name: "drawio_rename_page",
        description: "Rename a page by id, name or index.",
        readOnly: false,
        parameters: {
            ...pageSelector(),
            new_name: Type.String({ minLength: 1 }),
        },
        required: ["new_name"],
    },
    {
        mcpName: "delete_page",
        name: "drawio_delete_page",
        description: "Delete a page by id, name or index.",
        readOnly: false,
        destructive: true,
        parameters: pageSelector(),
        required: [],
    },
]

export const main = {
    name: "@next-ai-drawio/agh-mcp-server",
    apply(ctx) {
        const client = new McpStdioClient()
        const disposers = TOOLS.map((tool) => registerTool(ctx, client, tool))
        return () => {
            for (const dispose of disposers) if (typeof dispose === "function") dispose()
            client.close()
        }
    },
}

export const inject = ["tools"]
export default main
