import { readFileSync } from 'node:fs'
import ts from 'typescript'

const order = ['primary', 'id', 'value', 'enum', 'date', 'created', 'updated', 'deleted', 'relation']
const dates = new Set(['date', 'created', 'updated', 'deleted'])
const timeTypes = new Set(['ZodDate', 'ZodCoercedDate', 'ZodISODateTime', 'ZodISODate', 'ZodISOTime'])
const masks = new Set(['pick', 'omit', 'partial'])
const shapes = new Set(['object', 'strictObject', 'looseObject', 'extend', 'safeExtend', ...masks])
const wrappers = new Set(['nullable', 'optional', 'nonoptional', 'default', 'prefault', 'catch', 'readonly'])
const fieldHeading = /^\/\/\s*(?:ids?|identifiers|primary ids?|foreign keys?|primitives?|values?|enums?|dates?|timestamps?|date\/time|relationships?|relations?)(?: fields?)?\s*:?$/i

function group(name, kind) {

    if (kind === 'relation') {
        return kind
    }

    if (name === 'id' || kind === 'primary') {
        return 'primary'
    }

    if (/(?:^|_)(?:id|ids)$/i.test(name) || /(?:Id|Ids|ID|IDs)$/.test(name) ||
        name === 'media_lookup_key' || name === 'uploadedBy') {
        return 'id'
    }

    if (name === 'created_at' || name === 'createdAt') {
        return 'created'
    }

    if (name === 'updated_at' || name === 'updatedAt') {
        return 'updated'
    }

    return name === 'deleted' ? 'deleted' : kind

}

function spacingGroup(kind) {

    if (kind === 'primary') {
        return 'id'
    }

    return dates.has(kind) ? 'date' : kind

}

function checkSpacing(fields, route, report) {

    const compact = route || fields.length <= 5

    for (let index = 1; index < fields.length; index++) {

        const current = fields[index]
        const previous = fields[index - 1]
        const left = spacingGroup(group(previous.name, previous.kind))
        const right = spacingGroup(group(current.name, current.kind))

        // A shared spread or an unresolved type cannot establish a local group boundary.
        if (current.gap === undefined || (!compact && (!left || !right))) {
            continue
        }

        const expected = !compact && left !== right ? 1 : 0

        if (current.gap !== expected) {

            const rule = route ? '#52' : '#51'
            const message = expected ? 'Leave one blank line before the next field group.' : 'Keep these fields together.'
            report(current.location, `${rule}  ${message}`)

        }

    }

}

function checkOrder(fields, report, review) {

    let previous

    for (const field of fields) {

        const kind = group(field.name, field.kind)

        if (!kind) {

            review(field.location, `#49  Confirm the field group for ${field.name}.`)
            continue

        }

        if (previous && order.indexOf(kind) < order.indexOf(previous)) {

            let rule = '#49'

            if (kind === 'primary' || kind === 'id') {
                rule = '#48'
            } else if (dates.has(previous) && dates.has(kind)) {
                rule = '#50'
            }

            report(field.location, `${rule}  Move ${field.name} before the ${previous} group.`)
            continue

        }

        previous = kind

    }

}

// Keep a generic parameter's group only when all callers agree. An unresolved
// argument counts as uncertainty even when another caller has a concrete type.
export function recordSchemaArguments(context, signature) {

    const { checker, schemaKinds } = context
    const types = checker.getTypeArgumentsForResolvedSignature(signature)

    for (const [index, parameter] of signature.declaration.typeParameters.entries()) {

        const key = checker.getTypeAtLocation(parameter)

        if (!checker.getBaseConstraintOfType(key)?.getProperty('_zod')) {
            continue
        }

        const kind = zodKind(checker, types?.[index])
        const agrees = !schemaKinds.has(key) || schemaKinds.get(key) === kind
        schemaKinds.set(key, agrees ? kind : undefined)

    }

}

function zodKind(checker, type, schemaKinds) {

    if (!type) {
        return undefined
    }

    if (type.isTypeParameter()) {
        return schemaKinds?.get(type)
    }

    if (timeTypes.has(type.symbol?.name)) {
        return 'date'
    }

    const def = checker.getTypeOfPropertyOfType(type, 'def')

    if (!def) {
        return undefined
    }

    const part = key => checker.getTypeOfPropertyOfType(def, key)
    const kind = part('type')?.value

    if (wrappers.has(kind)) {
        return zodKind(checker, part('innerType'), schemaKinds)
    }

    if (kind === 'array') {
        return zodKind(checker, part('element'), schemaKinds)
    }

    if (kind === 'pipe') {
        return zodKind(checker, part('in'), schemaKinds) ?? zodKind(checker, part('out'), schemaKinds)
    }

    if (kind === 'union') {

        const variants = part('options')?.typeArguments ?? []
        const kinds = new Set(variants.map(variant => zodKind(checker, variant, schemaKinds)))

        return kinds.size === 1 ? kinds.values().next().value : undefined

    }

    if (kind === 'object') {
        return 'relation'
    }

    if (kind === 'date' || kind === 'enum') {
        return kind
    }

    if (['string', 'boolean', 'number', 'bigint', 'literal', 'record', 'custom', 'any', 'unknown', 'null'].includes(kind)) {
        return 'value'
    }

    return undefined

}

export function checkZodFields(context, call, options, report, review) {

    const { checker, schemaKinds } = context
    const method = call.expression.name?.text

    if (!shapes.has(method) || options.properties.length < 2) {
        return
    }

    // A pick or omit mask contains booleans. Read the field types from its source schema.
    const mask = masks.has(method)
    const shape = mask && checker.getTypeOfPropertyOfType(checker.getTypeAtLocation(call.expression.expression), 'shape')
    const source = call.getSourceFile()
    const route = /(?:\/routes\/|Routes\.ts$)/.test(source.fileName)
    const fields = []
    let previous

    for (const field of options.properties) {

        const comments = ts.getLeadingCommentRanges(source.text, field.pos) ?? []

        if (comments.some(note => fieldHeading.test(source.text.slice(note.pos, note.end).trim()))) {
            report(field, '#51  Remove the schema group heading. Use field spacing to show groups.')
        }

        if (!ts.isPropertyAssignment(field) && !ts.isShorthandPropertyAssignment(field)) {

            previous = undefined
            continue

        }

        const name = field.name.text

        if (!name) {

            review(field, '#49  Confirm the group of this computed field name.')
            previous = undefined
            continue

        }

        const value = field.initializer ?? field.name
        const type = mask ? shape && checker.getTypeOfPropertyOfType(shape, name) : checker.getTypeAtLocation(value)
        let kind = zodKind(checker, type, schemaKinds)

        // Older Zod string validators can retain the plain string type.
        for (let step = value; ts.isCallExpression(step) && ts.isPropertyAccessExpression(step.expression); step = step.expression.expression) {

            if (['datetime', 'date', 'time'].includes(step.expression.name.text)) {
                kind = 'date'
            }

        }

        let gap

        if (previous) {

            const between = source.text.slice(previous.end, field.getStart(source)).replace(/\/\*[\s\S]*?\*\//g, '/* */')
            gap = between.split('\n').slice(1, -1).filter(line => !line.trim()).length

        }

        fields.push({
            name,
            kind,
            location: field.name,
            gap,
        })

        previous = field

    }

    if (fields.length > 1) {

        checkOrder(fields, report, review)
        checkSpacing(fields, route, report)

    }

}

export function checkPrismaFields(path, report, review) {

    const source = readFileSync(path, 'utf8')
    const models = new Set(Array.from(source.matchAll(/^\s*model\s+(\w+)\s*\{/gm), match => match[1]))
    const enums = new Set(Array.from(source.matchAll(/^\s*enum\s+(\w+)\s*\{/gm), match => match[1]))
    let fields
    let attributes = false
    let blankLines = 0
    const keys = new Set()
    const primary = new Set()

    for (const [index, raw] of source.split('\n').entries()) {

        const line = raw.split('//')[0].trim()

        if (fields && fieldHeading.test(raw.trim())) {
            report(index + 1, '#51  Remove the Prisma field group heading.')
        }

        if (/^model\s+\w+\s*\{/.test(line)) {

            fields = []
            attributes = false
            blankLines = 0
            keys.clear()
            primary.clear()
            continue

        }

        if (!fields || !line) {

            if (fields && !raw.trim()) {
                blankLines++
            }

            continue

        }

        if (line !== '}' && !/^ {4}\S/.test(raw)) {
            report(index + 1, '#78  Indent each Prisma model entry by four spaces.')
        }

        const gap = blankLines
        blankLines = 0

        if (line === '}') {

            for (const field of fields) {

                if (primary.has(field.name)) {
                    field.kind = 'primary'
                } else if (keys.has(field.name)) {
                    field.kind = 'id'
                }

            }

            checkOrder(fields, report, review)
            checkSpacing(fields, false, report)

            if (attributes && gap !== 0) {
                report(index + 1, '#54  Close the model directly after its last @@ attribute.')
            }

            fields = undefined
            continue

        }

        const keyList = line.match(/(?:@@id\(\s*|@relation\([^)]*\bfields:\s*)\[([^\]]+)\]/)

        if (keyList) {

            const target = line.startsWith('@@id') ? primary : keys

            for (const key of keyList[1].split(',')) {
                target.add(key.trim())
            }

        }

        if (line.startsWith('@@')) {

            if (gap !== (attributes ? 0 : 1)) {
                report(index + 1, '#54  Keep @@ attributes together after one blank line below the fields.')
            }

            attributes = true
            continue

        }

        const field = line.match(/^(\w+)\s+(\w+)/)

        if (!field) {
            continue
        }

        const [, name, type] = field

        if (attributes) {
            report(index + 1, '#54  Move all fields above the @@ attributes.')
        }

        let kind = 'value'

        if (models.has(type)) {
            kind = 'relation'
        } else if (/@id\b/.test(line)) {
            kind = 'primary'
        } else if (enums.has(type)) {
            kind = 'enum'
        } else if (type === 'DateTime') {
            kind = 'date'
        }

        fields.push({
            name,
            kind,
            location: index + 1,
            gap,
        })

    }

    return models.size

}
