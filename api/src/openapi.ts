const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` })
const body = (schema: object) => ({ 'application/json': { schema } })
const ok = (schema: object) => ({ description: 'OK', content: body(schema) })
const errors = (...codes: number[]) => Object.fromEntries(codes.map((c) => [c, { $ref: `#/components/responses/E${c}` }]))
const DESC: Record<number, string> = {
  401: 'Token is missing, invalid or revoked',
  403: 'Token does not have the needed scope',
  409: 'The shift changed since it was read (details.current, or details.items for batch), or the Idempotency-Key was reused with another body',
  422: 'Invalid date, body or shift type',
  429: 'Too many requests. See Retry-After',
}
const date = { type: 'string', format: 'date', examples: ['2027-01-10'] }
const nullable = (type: string) => ({ type: [type, 'null'] })
const note = { type: ['string', 'null'], maxLength: 2000, description: 'Memo of the day, shared with assignments in the app. Omit to keep the current memo; null or "" clears it.' }
const expectedVersion = { type: ['integer', 'null'], format: 'int64', description: 'If sent, the write happens only when the current version matches. 0 or null means "no shift yet".' }
const input = { shiftTypeId: { type: 'string' }, note, expectedVersion }
const dateParam = { name: 'date', in: 'path', required: true, schema: date }

export const openapi = (origin: string) => ({
  openapi: '3.1.0',
  info: {
    title: 'Shift Tap Calendar API',
    version: '1.0.0',
    description:
      'Read and write the shifts of the token owner. One shift per day. Dates are calendar dates in Asia/Tokyo. Send a descriptive User-Agent; some default library ones are blocked before they reach the API. Each token may make about 60 requests per minute.',
  },
  servers: [{ url: `${origin}/api/v1` }],
  security: [{ token: [] }],
  paths: {
    '/health': { get: { operationId: 'health', security: [], responses: { 200: ok({ type: 'object', properties: { ok: { type: 'boolean' }, version: { type: 'string' } } }) } } },
    '/me': {
      get: {
        operationId: 'getMe',
        responses: {
          200: ok({
            type: 'object',
            properties: {
              user: {
                type: 'object',
                properties: { id: { type: 'string' }, timezone: { type: 'string' }, scopes: { type: 'array', items: { enum: ['shifts:read', 'shifts:write'] } } },
              },
            },
          }),
          ...errors(401, 429),
        },
      },
    },
    '/shift-types': {
      get: {
        operationId: 'listShiftTypes',
        summary: 'Shift types of the user. Only active ones can be set',
        responses: { 200: ok({ type: 'object', properties: { shiftTypes: { type: 'array', items: ref('ShiftType') } } }), ...errors(401, 403, 429) },
      },
    },
    '/shifts': {
      get: {
        operationId: 'listShifts',
        summary: 'Shifts from..to, both inclusive, up to 366 days. Days without a shift are left out',
        parameters: ['from', 'to'].map((name) => ({ name, in: 'query', required: true, schema: date })),
        responses: {
          200: ok({ type: 'object', properties: { from: date, to: date, shifts: { type: 'array', items: ref('Shift') } } }),
          ...errors(401, 403, 422, 429),
        },
      },
    },
    '/shifts/{date}': {
      put: {
        operationId: 'putShift',
        summary: 'Set or replace the shift of one day. Idempotent',
        parameters: [dateParam],
        requestBody: { required: true, content: body({ type: 'object', required: ['shiftTypeId'], properties: input }) },
        responses: { 200: ok(ref('Shift')), ...errors(401, 403, 409, 422, 429) },
      },
      delete: {
        operationId: 'deleteShift',
        summary: 'Remove the shift of one day. The memo and assignments of the day stay. Idempotent',
        parameters: [dateParam],
        responses: { 200: ok({ type: 'object', properties: { date, deleted: { type: 'boolean' } } }), ...errors(401, 403, 409, 422, 429) },
      },
    },
    '/shifts/batch': {
      put: {
        operationId: 'putShifts',
        summary: 'Set up to 62 days. Saves all of them or none',
        parameters: [{ name: 'Idempotency-Key', in: 'header', schema: { type: 'string', maxLength: 200 }, description: 'The same key and body within 24 hours returns the first result' }],
        requestBody: {
          required: true,
          content: body({
            type: 'object',
            required: ['items'],
            properties: { items: { type: 'array', minItems: 1, maxItems: 62, items: { type: 'object', required: ['date', 'shiftTypeId'], properties: { date, ...input } } } },
          }),
        },
        responses: { 200: ok({ type: 'object', properties: { shifts: { type: 'array', items: ref('Shift') } } }), ...errors(401, 403, 409, 422, 429) },
      },
    },
  },
  components: {
    securitySchemes: { token: { type: 'http', scheme: 'bearer', description: 'Personal access token made in the app: menu > 外部連携（API）' } },
    responses: Object.fromEntries(Object.entries(DESC).map(([c, description]) => [`E${c}`, { description, content: body(ref('Error')) }])),
    schemas: {
      ShiftType: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'Stays the same when the label changes' },
          label: { type: 'string' },
          startTime: nullable('string'),
          endTime: nullable('string'),
          color: { type: 'string' },
          sortOrder: { type: 'integer' },
          active: { type: 'boolean' },
        },
      },
      Shift: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'Same as date' },
          date,
          shiftTypeId: { type: 'string' },
          label: { type: 'string' },
          startAt: { type: ['string', 'null'], format: 'date-time' },
          endAt: { type: ['string', 'null'], format: 'date-time', description: 'The next day for night shifts' },
          timezone: { const: 'Asia/Tokyo' },
          note: { type: 'string', description: 'Memo of the day, shared with assignments in the app' },
          version: { type: 'integer', format: 'int64', description: 'Grows with every change of the day, also when only the memo or assignments change. Not consecutive' },
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' },
        },
      },
      Error: {
        type: 'object',
        properties: { error: { type: 'object', properties: { code: { type: 'string' }, message: { type: 'string' }, details: { type: 'object' } } } },
      },
    },
  },
})
