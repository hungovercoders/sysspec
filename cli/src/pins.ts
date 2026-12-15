/** Single source for the external tool versions the CLI shells out to,
 * and the sysspec-mcp npm version the init scaffold pins in .mcp.json.
 * datacontract-cli is the one Python tool, run via uvx - the reason uv
 * stays in the scaffolded mise.toml. */

export const SYSSPEC_MCP = "sysspec-mcp@1.0.3";

export const ASYNCAPI_CLI = "@asyncapi/cli@5.0.7";
export const DATACONTRACT_CLI = "datacontract-cli==1.2.0";
export const SPECTRAL_CLI = "@stoplight/spectral-cli@6.16.3";
export const GHERKIN_LINT = "gherkin-lint@4.2.4";
export const MERMAID_CLI = "@mermaid-js/mermaid-cli@11.16.0";

// `sysspec site check` loads the built site in Playwright's Chromium and
// runs axe-core in the page; both are fetched by npx when not installed.
export const PLAYWRIGHT = "playwright@1.63.0";
export const AXE_CORE = "axe-core@4.14.1";

// `sysspec verify` fuzzes an implementation against its OpenAPI with
// schemathesis, the toolchain's other Python tool, also run via uvx.
export const SCHEMATHESIS = "schemathesis==4.36.1";
