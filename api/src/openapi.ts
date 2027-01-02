const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` })
const body = (schema: object) => ({ 'application/json': { schema } })
const ok = (schema: object) => ({ description: 'OK', content: body(schema) })
const errors = (...codes: number[]) => Object.fromEntries(codes.map((c) => [c, { $ref: `#/components/responses/E${c}` }]))
const DESC: Record<number, string> = {
  401: 'Token is missing, invalid or revoked',
  404: 'No such event',
  403: 'Token does not have the needed scope',
  409: 'The shift changed since it was read (details.current, or details.items for batch), or the Idempotency-Key was reused with another body',
  422: 'Invalid date, body or id',
  429: 'Too many requests. See Retry-After',
}
const date = { type: 'string', format: 'date', examples: ['2027-01-10'] }
const nullable = (type: string) => ({ type: [type, 'null'] })
const note = { type: ['string', 'null'], maxLength: 2000, description: 'Memo of the day, shared with assignments in the app. Omit to keep the current memo; null or "" clears it.' }
const expectedVersion = { type: ['integer', 'null'], format: 'int64', description: 'If sent, the write happens only when the current version matches. 0 or null means "no shift yet".' }
const input = { shiftTypeId: { type: 'string' }, note, expectedVersion }
const query = (name: string, schema: object, description = '', required = false) => ({ name, in: 'query', required, schema, description })
const range = ['from', 'to'].map((name) => query(name, date, 'Inclusive. Up to 366 days', true))
const idParam = { name: 'id', in: 'path', required: true, schema: { type: 'string' } }
const scope = { enum: ['this', 'following', 'all'], description: 'Required when the event repeats: only this occurrence, this and later ones, or all' }
const occurrenceDate = { ...date, description: 'Start date of the occurrence. Required for scope this and following' }
const eventInput = {
  title: { type: 'string', maxLength: 200 },
  startDate: date,
  endDate: { ...date, description: 'Inclusive. Omit on create for a one-day event; omit on change to keep the length' },
  colorId: { type: 'string', description: 'From /event-colors. Omit to use the first color' },
  note: { type: ['string', 'null'], maxLength: 2000 },
  repeat: { oneOf: [{ type: 'null' }, ref('Repeat')] },
}
const list = (name: string, schema: string) => ok({ type: 'object', properties: { [name]: { type: 'array', items: ref(schema) } } })
const dateParam = { name: 'date', in: 'path', required: true, schema: date }

export const openapi = (origin: string) => ({
  openapi: '3.1.0',
  info: {
    title: 'Shift Tap Calendar API',
    version: '1.1.0',
    description:
      'Read and write the calendar of the token owner: shifts, assignments, the memo of each day, and events. One shift per day. Events have dates only, no times. Look up ids from /shift-types, /assignment-types and /event-colors; do not guess them. Before changing or deleting anything, show the user what will change and get their OK, and send expectedVersion. Tokens with only the shifts scopes cannot use /days, /events, /assignment-types or /event-colors. Dates are calendar dates in Asia/Tokyo. Send a descriptive User-Agent; some default library ones are blocked before they reach the API. Each token may make about 60 requests per minute.',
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
                properties: { id: { type: 'string' }, timezone: { type: 'string' }, scopes: { type: 'array', items: { enum: ['shifts:read', 'shifts:write', 'calendar:read', 'calendar:write'] } } },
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
    '/assignment-types': {
      get: { operationId: 'listAssignmentTypes', summary: 'Assignment buttons of the user', responses: { 200: list('assignmentTypes', 'AssignmentType'), ...errors(401, 403, 429) } },
    },
    '/days': {
      get: {
        operationId: 'listDays',
        summary: 'Everything entered per day except events: shift, assignments and memo. Empty days are left out',
        parameters: range,
        responses: { 200: ok({ type: 'object', properties: { from: date, to: date, days: { type: 'array', items: ref('Day') } } }), ...errors(401, 403, 422, 429) },
      },
    },
    '/days/{date}': {
      put: {
        operationId: 'putDay',
        summary: 'Replace the assignments, the memo or both of one day. Fields left out and the shift stay as they are. To add one assignment, read the day, then send the full list',
        parameters: [dateParam],
        requestBody: {
          required: true,
          content: body({
            type: 'object',
            properties: {
              assignments: {
                type: 'array',
                maxItems: 20,
                items: {
                  type: 'object',
                  properties: { assignmentTypeId: { type: 'string' }, label: { type: 'string', maxLength: 50 }, color: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' } },
                  description: 'assignmentTypeId, or a label with an optional color',
                },
              },
              note,
              expectedVersion: { ...expectedVersion, description: 'If sent, the write happens only when the current version matches. 0 or null means the day is empty' },
            },
          }),
        },
        responses: { 200: ok(ref('Day')), ...errors(401, 403, 409, 422, 429) },
      },
    },
    '/event-colors': {
      get: { operationId: 'listEventColors', summary: 'Event colors. The label is what the user uses the color for and may be empty', responses: { 200: list('eventColors', 'EventColor'), ...errors(401, 403, 429) } },
    },
    '/events': {
      get: {
        operationId: 'listEvents',
        summary: 'Events that touch from..to, and each of their occurrences in that range',
        parameters: range,
        responses: {
          200: ok({
            type: 'object',
            properties: {
              from: date,
              to: date,
              events: { type: 'array', items: ref('Event') },
              occurrences: { type: 'array', items: { type: 'object', properties: { eventId: { type: 'string' }, title: { type: 'string' }, startDate: date, endDate: date } } },
            },
          }),
          ...errors(401, 403, 422, 429),
        },
      },
      post: {
        operationId: 'createEvent',
        parameters: [{ name: 'Idempotency-Key', in: 'header', schema: { type: 'string', maxLength: 200 }, description: 'Resending the same key and body does not make a second event' }],
        requestBody: { required: true, content: body({ type: 'object', required: ['title', 'startDate'], properties: eventInput }) },
        responses: { 200: ok(ref('Event')), ...errors(401, 403, 409, 422, 429) },
      },
    },
    '/events/{id}': {
      get: { operationId: 'getEvent', parameters: [idParam], responses: { 200: ok(ref('Event')), ...errors(401, 403, 404, 429) } },
      patch: {
        operationId: 'patchEvent',
        summary: 'Change the fields sent. For a repeating event the dates are those of the chosen occurrence, and scope this or following can split off a new event',
        parameters: [idParam],
        requestBody: {
          required: true,
          content: body({ type: 'object', properties: { ...eventInput, scope, occurrenceDate, expectedVersion: { type: 'integer', format: 'int64' } } }),
        },
        responses: {
          200: ok({ type: 'object', properties: { events: { type: 'array', items: ref('Event'), description: 'All events that were changed or made' } } }),
          ...errors(401, 403, 404, 409, 422, 429),
        },
      },
      delete: {
        operationId: 'deleteEvent',
        summary: 'Delete an event or some of its occurrences. A whole event goes to the trash, where the user can restore it in the app for 30 days',
        parameters: [idParam, query('scope', scope), query('occurrenceDate', occurrenceDate), query('expectedVersion', { type: 'integer', format: 'int64' })],
        responses: {
          200: ok({
            type: 'object',
            properties: {
              id: { type: 'string' },
              deleted: { type: 'boolean', description: 'false if it was already gone' },
              events: { type: 'array', items: ref('Event'), description: 'What remains of a repeating event' },
            },
          }),
          ...errors(401, 403, 409, 422, 429),
        },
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
      AssignmentType: {
        type: 'object',
        properties: { id: { type: 'string' }, label: { type: 'string' }, color: { type: 'string' }, sortOrder: { type: 'integer' }, active: { type: 'boolean' } },
      },
      EventColor: { type: 'object', properties: { id: { type: 'string' }, label: { type: 'string' }, color: { type: 'string' }, sortOrder: { type: 'integer' } } },
      Day: {
        type: 'object',
        properties: {
          date,
          shift: { oneOf: [{ type: 'null' }, ref('Shift')] },
          assignments: { type: 'array', items: { type: 'object', properties: { label: { type: 'string' }, color: { type: 'string' } } } },
          note: { type: 'string' },
          version: { type: 'integer', format: 'int64', description: 'Same number as the version of the shift of that day. 0 when the day is empty' },
          updatedAt: { type: ['string', 'null'], format: 'date-time' },
        },
      },
      Repeat: {
        type: 'object',
        required: ['freq'],
        properties: {
          freq: { enum: ['daily', 'weekly', 'monthly', 'yearly'] },
          interval: { type: 'integer', minimum: 1, maximum: 999, default: 1 },
          weekdays: { type: 'array', items: { type: 'integer', minimum: 0, maximum: 6 }, description: 'For weekly. 0 is Sunday. Empty means the weekday of startDate' },
          monthlyBy: { enum: ['date', 'weekday'], default: 'date', description: 'For monthly: the same day number, or the same nth weekday' },
          until: { type: ['string', 'null'], format: 'date', description: 'Last day, inclusive. Use until or count, not both' },
          count: { type: ['integer', 'null'], minimum: 1, maximum: 999 },
        },
      },
      Event: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          title: { type: 'string' },
          startDate: { ...date, description: 'For a repeating event, the first occurrence' },
          endDate: date,
          colorId: nullable('string'),
          color: { type: 'string' },
          colorLabel: { type: 'string' },
          note: { type: 'string' },
          repeat: { oneOf: [{ type: 'null' }, ref('Repeat')] },
          excludedDates: { type: 'array', items: date, description: 'Occurrences that were removed' },
          version: { type: 'integer', format: 'int64' },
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
