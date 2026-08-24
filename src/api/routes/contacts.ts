import type { FastifyPluginAsync } from 'fastify';

import { whatsapp } from '../../client/whatsapp-client.js';
import { mapContact } from '../../events/entity-mapper.js';
import { listContactsQuerySchema } from '../schemas.js';
import { envelope, errorResponseSchema, ok } from '../response.js';
import { contactSchema } from '../dto-schemas.js';
import { z } from 'zod';

export const contactRoutes: FastifyPluginAsync = async (app) => {
  app.get('/contacts', {
    schema: {
      tags: ['contacts'],
      summary: 'List known contacts',
      querystring: listContactsQuerySchema,
      response: {
        200: envelope(z.array(contactSchema)),
        401: errorResponseSchema,
        503: errorResponseSchema,
      },
    },
    handler: async (request) => {
      const { limit, offset, onlyMyContacts } = request.query as {
        limit: number;
        offset: number;
        onlyMyContacts: boolean;
      };

      const matching = (await whatsapp.getContacts()).filter((contact) =>
        onlyMyContacts ? contact.isMyContact : true,
      );

      const page = matching.slice(offset, offset + limit).map(mapContact);

      return ok(page, {
        count: page.length,
        total: matching.length,
        limit,
        offset,
        hasMore: offset + page.length < matching.length,
      });
    },
  });

  app.get('/contacts/:contactId/avatar', {
    schema: {
      tags: ['contacts'],
      summary: 'Profile picture URL for a contact or group',
      description: 'Returns null when the picture is unset or not visible to this account.',
      params: z.object({ contactId: z.string() }),
      response: {
        200: envelope(z.object({ id: z.string(), url: z.string().nullable() })),
        401: errorResponseSchema,
        503: errorResponseSchema,
      },
    },
    handler: async (request) => {
      const { contactId } = request.params as { contactId: string };
      return ok({ id: contactId, url: await whatsapp.getProfilePicUrl(contactId) });
    },
  });

  app.get('/contacts/:contactId', {
    schema: {
      tags: ['contacts'],
      summary: 'Fetch a single contact',
      params: z.object({ contactId: z.string() }),
      response: { 200: envelope(contactSchema), 401: errorResponseSchema, 503: errorResponseSchema },
    },
    handler: async (request) => {
      const { contactId } = request.params as { contactId: string };
      const client = whatsapp.requireReady();
      return ok(mapContact(await client.getContactById(contactId)));
    },
  });
};
