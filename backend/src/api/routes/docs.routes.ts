import { Router } from 'express';
import swaggerUi from 'swagger-ui-express';

/** Serves the OpenAPI document at /api-docs.json and Swagger UI at /api-docs. */
export function docsRouter(document: object): Router {
  const router = Router();

  router.get('/api-docs.json', (_req, res) => {
    res.json(document);
  });

  router.use(
    '/api-docs',
    swaggerUi.serve,
    swaggerUi.setup(document, {
      customSiteTitle: 'Factory Traffic Interlock API',
      swaggerOptions: {
        // Never send the document to the public online validator.
        validatorUrl: null,
        displayRequestDuration: true,
        tryItOutEnabled: true,
      },
    }),
  );

  return router;
}
