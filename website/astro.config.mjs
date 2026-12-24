// @ts-check
import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';
import { bundledPackagesPlugin } from '../scripts/third-party-notices.mjs';

// The sysspec website: docs for the tool itself (CLI, MCP server, plugin,
// the spec model). Distinct from docs-site/, which renders a suite.
// Served at the root of its own Cloudflare Worker (sysspec-site), so no
// base-path handling is needed.
//
// The site's permanent home (kept in step with src/lib/links.ts, which
// astro.config cannot import). SYSSPEC_SITE_URL overrides it for preview
// deployments served from a *.workers.dev alias, so their canonical tags
// and sitemap point at themselves rather than at production.
const siteUrl = (process.env.SYSSPEC_SITE_URL || 'https://sysspec.dev').replace(/\/$/, '');

export default defineConfig({
  site: siteUrl,
  // Records what the client bundle contains so `npm run build` can write
  // dist/third-party-notices.txt (see scripts/third-party-notices.mjs).
  vite: { plugins: [bundledPackagesPlugin()] },
  integrations: [
    starlight({
      title: 'sysspec',
      customCss: ['./src/styles/fonts.css', './src/styles/theme.css'],
      components: {
        SiteTitle: './src/components/SiteTitle.astro',
        Footer: './src/components/Footer.astro',
      },
      expressiveCode: {
        themes: ['github-dark-default', 'github-light'],
        styleOverrides: { borderRadius: '10px', codeFontFamily: 'var(--ss-font-mono)', codeFontSize: '0.8125rem' },
      },
      head: [
        // og:image must be absolute, hence the known origin above.
        { tag: 'meta', attrs: { property: 'og:image', content: `${siteUrl}/og.png` } },
        { tag: 'meta', attrs: { name: 'twitter:card', content: 'summary_large_image' } },
        { tag: 'meta', attrs: { name: 'theme-color', content: '#2456e6' } },
      ],
      description:
        'System specs first: AsyncAPI, OpenAPI, ODCS data contracts and Gherkin as enforceable system intent, with deterministic gates.',
      pagefind: true,
      social: [
        {
          icon: 'github',
          label: 'GitHub',
          href: 'https://github.com/hungovercoders/sysspec',
        },
      ],
      // By what a reader came to do, then the reference they look things
      // up in.
      sidebar: [
        { label: 'Overview', link: '/' },
        {
          label: 'Start',
          items: [
            { label: 'Getting started', link: '/getting-started/' },
            { label: 'The live demo', link: '/demo/' },
            { label: 'Setting up repositories', link: '/repositories/' },
            { label: 'Adopting an existing API', link: '/adopting/' },
            { label: 'From one service to many', link: '/growing/' },
            { label: 'Upgrading', link: '/upgrading/' },
            { label: 'Releases and versions', link: '/releases/' },
            { label: 'Questions', link: '/questions/' },
          ],
        },
        {
          // One small system, start to finish: the tutorial is its first lesson.
          label: 'Course',
          items: [
            { label: 'The course', link: '/course/' },
            { label: '1. A first gated change', link: '/tutorial/' },
            { label: '2. A second service', link: '/course/second-service/' },
            { label: '3. A breaking change', link: '/course/breaking-change/' },
            { label: '4. Ask the specs', link: '/course/ask-the-specs/' },
            { label: '5. Build against a pin', link: '/course/build-against-a-pin/' },
            { label: '6. Make it pass', link: '/course/make-it-pass/' },
            { label: '7. The consumer\'s side', link: '/course/consume-it/' },
            { label: '8. Who owns it', link: '/course/who-owns-it/' },
            { label: '9. A contract from nothing', link: '/course/write-a-contract/' },
            { label: '10. What the words mean', link: '/course/what-words-mean/' },
            { label: '11. A client and its journey', link: '/course/a-client/' },
            { label: '12. Write a spec with an agent', link: '/course/with-an-agent/' },
          ],
        },
        {
          label: 'Write specs',
          items: [
            { label: 'The model', link: '/model/' },
            { label: 'Manifest reference', link: '/manifests/' },
            { label: 'Conventions', link: '/conventions/' },
            { label: 'Mock example files', link: '/mocks-examples/' },
          ],
        },
        {
          label: 'Implement or consume',
          items: [
            { label: 'Implement or consume a service', link: '/implement-and-consume/' },
            { label: 'contracts.lock & .contracts/', link: '/contracts-lock/' },
            { label: 'The template protocol', link: '/template-protocol/' },
          ],
        },
        {
          // Reading the specs by asking them is the cheapest way in, and
          // it is not only agents doing the asking.
          label: 'Read and ask',
          items: [
            { label: 'Ask the specs', link: '/ask-the-specs/' },
            { label: 'The catalog', link: '/catalog/' },
            { label: 'Claude Code plugin & skills', link: '/plugin-and-skills/' },
          ],
        },
        {
          label: 'Run it in CI',
          items: [
            { label: 'Gates and CI', link: '/gates-and-ci/' },
            { label: 'check:version', link: '/gates/check-version/' },
            { label: 'check:compat', link: '/gates/check-compat/' },
            { label: 'check:intent', link: '/gates/check-intent/' },
            { label: 'lint:manifest', link: '/gates/lint-manifest/' },
            { label: 'lint:specs', link: '/gates/lint-specs/' },
            { label: 'lint:features', link: '/gates/lint-features/' },
            { label: 'lint:datacontracts', link: '/gates/lint-datacontracts/' },
            { label: 'check:codeowners', link: '/gates/codeowners/' },
            { label: 'check:teams', link: '/gates/check-teams/' },
            { label: 'catalog:diagrams', link: '/gates/catalog-diagrams/' },
            { label: 'catalog:check', link: '/gates/site-check/' },
            { label: 'mocks:test', link: '/gates/mocks-test/' },
            { label: 'check:surface', link: '/gates/check-surface/' },
            { label: 'verify', link: '/gates/verify/' },
            { label: 'evidence check', link: '/gates/evidence-check/' },
            { label: 'null run', link: '/gates/null-run/' },
            { label: 'pin --check', link: '/gates/pin-check/' },
            { label: 'template check', link: '/gates/template-check/' },
          ],
        },
        {
          label: 'Reference',
          items: [
            { label: 'CLI (sysspec)', link: '/cli/' },
            { label: 'MCP server', link: '/mcp/' },
            { label: 'How big a suite can get', link: '/scale/' },
            { label: 'Glossary', link: '/glossary/' },
            { label: 'Troubleshooting', link: '/troubleshooting/' },
          ],
        },
      ],
    }),
  ],
});
