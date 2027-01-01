import { Logger } from '@nestjs/common';
import type { NestNodeApplication } from '@nestjs/platform-node';
import type { NodeRequest, NodeResponse } from '@nestjs/platform-node';
import { type OpenAPIObject, SwaggerModule } from '@nestjs/swagger';
import type { Env } from '../config/env.schema.js';
import { buildApiDocument, documentPage } from './document.js';
import { docsPassword } from './docs-password.js';
import { loadSamples } from './samples.js';
import { DOC_PAGES } from './sections.js';

/**
 * The documentation at `/docs`, one page per part of the API. The same files
 * can be imported into Postman: `/docs/all.json`, `/docs/shop.json`, …
 */
export function setupApiDocs(app: NestNodeApplication, env: Env): void {
  const password = env.SWAGGER_PASSWORD;
  if (password) app.use('/docs', docsPassword(password));

  const pages = new Map<string, OpenAPIObject>();
  const pageOf = (name: string): OpenAPIObject => {
    if (pages.size === 0) {
      const document = buildApiDocument(app, password);
      pages.set('all', document);
      for (const { page, title } of DOC_PAGES) {
        pages.set(page, documentPage(document, page, title, password));
      }
    }
    return pages.get(name)!;
  };

  const http = app.getHttpAdapter();
  for (const name of ['all', ...DOC_PAGES.map(({ page }) => page)]) {
    http.get(
      `/docs/${name}.json`,
      async (request: NodeRequest, response: NodeResponse) => {
        const samples = await loadSamples(app);
        const document = { ...pageOf(name), servers: [server(request, env)] };
        let json = JSON.stringify(document);
        for (const [placeholder, real] of samples) {
          json = json.replaceAll(placeholder, real);
        }
        response.setHeader('Cache-Control', 'no-store');
        response.type('application/json').send(json);
      },
    );
  }

  SwaggerModule.setup(
    'docs',
    app,
    // The page loads the files above. This one is never shown.
    { openapi: '3.0.0', info: { title: '', version: '' }, paths: {} },
    {
      raw: false,
      explorer: true,
      customSiteTitle: 'Gibe-market API',
      customCss: PAGE_CSS,
      swaggerOptions: {
        urls: [
          { name: 'Everything', url: './docs/all.json' },
          ...DOC_PAGES.map(({ page, title }) => ({
            name: title,
            url: `./docs/${page}.json`,
          })),
        ],
        docExpansion: 'none',
        filter: true,
        tryItOutEnabled: true,
        displayRequestDuration: true,
        defaultModelsExpandDepth: -1,
      },
    },
  );
  new Logger('ApiDocs').log(`API documentation at /docs`);
}

/** The full address, so an imported file works outside this page too. */
function server(request: NodeRequest, env: Env) {
  const scheme = env.NODE_ENV === 'production' ? 'https' : request.protocol;
  return { url: `${scheme}://${request.headers.host ?? 'localhost'}` };
}

/** Sessions are cookies, so there is nothing to type under "Authorize". */
const PAGE_CSS = `
  .swagger-ui .scheme-container { display: none }
  .swagger-ui .topbar { background: #16243d }
  .swagger-ui .topbar-wrapper > a { display: none }
  .swagger-ui .opblock-tag { font-size: 18px }
  .swagger-ui .info { margin: 28px 0 }
`;
