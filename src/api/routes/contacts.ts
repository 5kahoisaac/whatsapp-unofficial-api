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
      const { limit, onlyMyContacts } = request.query as { limit: number; onlyMyContacts: boolean };

      const contacts = (await whatsapp.getContacts())
        .filter((contact) => (onlyMyContacts ? contact.isMyContact : true))
        .slice(0, limit)
        .map(mapContact);

      return ok(contacts, { count: contacts.length, limit });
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
