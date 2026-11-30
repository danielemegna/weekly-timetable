import fastifyStatic from '@fastify/static'
import fastifyView from '@fastify/view'
import dayjs, { Dayjs as DayjsDate } from 'dayjs'
import isoWeek from 'dayjs/plugin/isoWeek'
import Fastify from 'fastify'
import fs from 'fs'
import handlebars from 'handlebars'
import path from 'path'
import { addToShift, addToShiftAsDefault } from './usecases/add'
import { getDatabaseOrDefault } from './usecases/db-access'
import { deleteFromDefaultShift, deleteFromShift } from './usecases/delete'
import { storeWeekNotes } from './usecases/store-week-notes'
import { getDefaultNamesFor, getNamesFor } from './usecases/view'
import { getWeekNotesFor } from './usecases/view-week-notes'

dayjs.extend(isoWeek)

const app = Fastify()

app.register(fastifyStatic, { root: path.join(__dirname, 'static'), wildcard: false })
app.register(fastifyView, { engine: { handlebars }, root: path.join(__dirname, 'views') })
app.register(require('@fastify/formbody'));

app.get('/', async (_request, reply) => {
  return reply.view('index.html')
})

app.get('/v2', async (request, reply) => {
  const { weekNumber: weekParam, year: yearParam, editor } = request.query as Record<string, string>
  let weekNumber = parseInt(weekParam || '')
  let year = parseInt(yearParam || '')

  if (Number.isNaN(weekNumber) || Number.isNaN(year)) {
    const today = dayjs()
    weekNumber = today.isoWeek()
    year = today.isoWeekYear()
  }

  const monday = getMondayOfWeek(weekNumber, year)
  const prevMonday = monday.subtract(1, 'week')
  const nextMonday = monday.add(1, 'week')
  const weekDbContent = getDatabaseOrDefault(weekNumber)

  return reply.view('v2.html', {
    weekNumber,
    year,
    monday: monday.toDate(),
    db: weekDbContent,
    prevWeekLink: `/v2?weekNumber=${prevMonday.isoWeek()}&year=${prevMonday.isoWeekYear()}&editor=${editor}`,
    nextWeekLink: `/v2?weekNumber=${nextMonday.isoWeek()}&year=${nextMonday.isoWeekYear()}&editor=${editor}`,
    allowEdit: editor === 'federica',
  })
})

app.get('/database/*', async (request, reply) => {
  const filePath = path.join(__dirname, 'database', (request.params as any)['*'])
  if (!fs.existsSync(filePath))
    return reply
      .header('Access-Control-Allow-Origin', '*')
      .code(404)
      .send()

  const content = fs.readFileSync(filePath, 'utf-8')
  return reply
    .type('application/json')
    .header('Access-Control-Allow-Origin', '*')
    .send(content)
})

app.get('/edit', async (request, reply) => {
  const queryParams = request.query as Record<string, string>
  try {
    const { weekNumber, year, dayOfWeek, shift, isDefaultWeek } = parseEditTarget(queryParams)
    const names = isDefaultWeek
      ? getDefaultNamesFor(dayOfWeek, shift)
      : getNamesFor(weekNumber, dayOfWeek, shift)

    return reply.view('edit.html', { names, weekNumber, year, isDefaultWeek })
  } catch (error) {
    return reply.code(400).send((error as Error).message)
  }
})

app.post('/edit', async (request, reply) => {
  const queryParams = request.query as Record<string, string>
  try {
    const { weekNumber, year, dayOfWeek, shift, isDefaultWeek } = parseEditTarget(queryParams)
    const { action, name } = request.body as any

    switch (action) {
      case 'add':
        if (isDefaultWeek)
          addToShiftAsDefault(dayOfWeek, shift, name)
        else
          addToShift(weekNumber, dayOfWeek, shift, name)
        break;
      case 'delete':
        if (isDefaultWeek)
          deleteFromDefaultShift(dayOfWeek, shift, name)
        else
          deleteFromShift(weekNumber, dayOfWeek, shift, name)
        break;
      default:
        throw Error(`Unknown edit action ${action}`)
    }

    reply.redirect(`/edit?${new URLSearchParams(queryParams).toString()}`)
  } catch (error) {
    return reply.code(400).send((error as Error).message)
  }
})

app.get('/edit-week-notes', async (request, reply) => {
  const queryParams = request.query as Record<string, string>
  const weekNumber = parseInt(queryParams.week || '1')

  const notes = getWeekNotesFor(weekNumber)

  return reply.view('edit-week-notes.html', { notes, weekNumber })
})

app.post('/edit-week-notes', async (request, reply) => {
  const queryParams = request.query as Record<string, string>
  const weekNumber = parseInt(queryParams.week || '1')
  const { notes } = request.body as any

  storeWeekNotes(notes, weekNumber)

  // auto-close after save
  reply.redirect(`/?editor=federica&weekNumber=${weekNumber}`)
})

app.listen({ port: 8125, host: '0.0.0.0' }, (err, address) => {
  if (err) throw err
  console.log(`Server listening at ${address}`)
})

type EditTarget = {
  weekNumber: number
  year: number
  dayOfWeek: number
  shift: number
  isDefaultWeek: boolean
}

function parseEditTarget(queryParams: Record<string, string>): EditTarget {
  const weekNumber = parseInt(queryParams.week || '')
  const year = parseInt(queryParams.year || '')
  const dayOfWeek = parseInt(queryParams.dayOfWeek || '')
  const shift = parseInt(queryParams.shift || '')
  const isDefaultWeek = queryParams.week === 'default'

  if (!isDefaultWeek && Number.isNaN(weekNumber))
    throw Error('The week query parameter is mandatory')

  if (!isDefaultWeek && Number.isNaN(year))
    throw Error('The year query parameter is mandatory')

  if (Number.isNaN(dayOfWeek))
    throw Error('The dayOfWeek query parameter is mandatory')

  if (Number.isNaN(shift))
    throw Error('The shift query parameter is mandatory')

  return { weekNumber, year, dayOfWeek, shift, isDefaultWeek }
}

function getMondayOfWeek(weekNumber: number, year: number): DayjsDate {
  const weekOneAnchor = dayjs(`${year}-01-04`)
  return weekOneAnchor.isoWeek(weekNumber).startOf('isoWeek')
}

handlebars.registerHelper('monthYear', (monday: Date) => dayjs(monday).format('MM.YYYY'))

handlebars.registerHelper('weekdayLabel', (dayOfWeek: number) =>
  ['lun', 'mar', 'mer', 'gio', 'ven', 'sab', 'dom'][dayOfWeek]
)

handlebars.registerHelper('dayOfMonth', (monday: Date, dayOfWeek: number) =>
  dayjs(monday).add(dayOfWeek, 'day').date()
)

handlebars.registerHelper('tableColorClass', (weekNumber: number) => {
    const cssClasses = ["blue", "green", "purple", "yellow", "pink"] //, "orange", "red"]
    return cssClasses[weekNumber % cssClasses.length]
})

handlebars.registerHelper('shiftClass', (names: string[]) =>
  !names || names.length === 0 ? 'empty' : names.length === 1 ? 'warn' : ''
)

handlebars.registerHelper('joinNames', (names: string[]) => names ? names.join(', ') : '')
