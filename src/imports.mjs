import { posix } from 'node:path'
import ts from 'typescript'

const groups = ['startup', 'packages', 'shared', 'feature']
const shared = /^src\/(?:app|config|errors|generated|middleware|models|repositories|services|utils)\//
const headings = /^(?:(?:shared|local|external|internal|feature|third[ -]party|node|package|foundational|application|module|user|core|project|common|other|app)(?: and (?:local|shared))? )?(?:imports?|dependencies|packages?|models?(?: and constants)?|services?|middleware|controllers?|repositories|routes?|constants?|helpers?|utilities|utils|types?|libraries|modules?|schemas?|configs?|wiring|setup|side effects?)$/i

function classify(file, node, presets) {

    const path = node.moduleSpecifier.text

    if (!node.importClause || presets.has('obelisk') && file === 'src/instrument.ts' && path === './services/sentry/sentryService') {
        return { group: 0 }
    }

    if (!path.startsWith('.')) {
        return { group: 1 }
    }

    if (!presets.has('obelisk')) {
        return { group: 3 }
    }

    const target = posix.join(posix.dirname(file), path)
    const provider = file.match(/^src\/services\/[^/]+\//)?.[0]

    if (shared.test(target) && !(provider && target.startsWith(provider))) {
        return { group: 2 }
    }

    const feature = target.match(/^src\/modules\/([^/]+)\//)?.[1]
    return { group: 3, feature }

}

function checkBindings(node, report) {

    const bindings = node.importClause?.namedBindings

    if (!bindings || !ts.isNamedImports(bindings)) {
        return
    }

    let previous

    for (const item of bindings.elements) {

        const name = (item.propertyName ?? item.name).text

        if (previous && previous.toLowerCase() > name.toLowerCase()) {
            report(item, `#7  Put ${name} before ${previous}. Keep the alias and type modifier attached.`)
        }

        previous = name

    }

}

function isHeading(text, modules) {

    const label = text.replace(/^\/[*/]+\s*|\s*\*\/$/g, '').replace(/[:\s-]+$/, '')

    if (/^[@/!]|[.?!]$/.test(label)) {
        return false
    }

    return headings.test(label) || /^(?:MARK:|#(?:end)?region\b|[-=*]{3,})/i.test(label) ||
        /^(?:application|startup|shared|feature|local|third[ -]party|side[- ]effects?|app)$/i.test(label) ||
        modules.has(label.replace(/[\s_-]+/g, '').toLowerCase())

}

export function checkImports(source, file, presets, report) {

    const container = presets.has('obelisk') && file === 'src/app/container.ts'
    const imports = source.statements.filter(ts.isImportDeclaration)

    if (!imports.length) {
        return
    }

    const entries = imports.map(node => {

        const { group, feature } = classify(file, node, presets)
        const bucket = container && feature ? feature.toLowerCase() : ''
        const path = node.moduleSpecifier.text

        return { node, group, feature, bucket, path }

    })

    const modules = new Set()

    for (const { feature } of entries) {

        if (feature) {
            modules.add(feature.replace(/[-_]+/g, '').toLowerCase())
        }

    }

    const line = offset => source.getLineAndCharacterOfPosition(offset).line
    const seen = new Set()
    const types = new Set()
    let previous
    let highest = 0
    let index = 0

    // A directive prologue must stay before imports to keep its meaning.
    while (index < source.statements.length && ts.isPrologueDirective(source.statements[index])) {
        index++
    }

    for (const entry of entries) {

        const { node, group, bucket, path } = entry

        if (source.statements[index] !== node) {
            report(node, '#1  Put static imports at the top, after any header or directives.')
        }

        index++
        const comments = ts.getLeadingCommentRanges(source.text, node.pos) ?? []

        for (const range of comments) {

            if (isHeading(source.text.slice(range.pos, range.end), modules)) {
                report(node, '#10  Remove the import group heading. Keep explanatory comments.')
            }

        }

        if (group < highest) {

            const rule = group === 0 ? '#8' : '#2'
            report(node, `${rule}  Put ${groups[group]} before ${groups[highest]}. Preserve startup execution order.`)

        }

        highest = Math.max(highest, group)

        if (previous) {

            const same = previous.group === group && previous.bucket === bucket
            const start = comments[0]?.pos ?? node.getStart(source)
            const gap = line(start) - line(previous.node.end) - 1

            if (gap !== (same ? 0 : 1)) {
                report(node, same ? '#3  Remove the gap inside this import group.' : '#3  Leave one blank line between groups.')
            }

            if (bucket && previous.bucket !== bucket && (seen.has(bucket) || previous.bucket > bucket)) {
                report(node, `#11  Keep ${entry.feature} imports together in module order.`)
            }

            if (same && group !== 0 && previous.path.toLowerCase() > path.toLowerCase()) {
                report(node, `#5  Put "${path}" before "${previous.path}". Sort paths inside this group only.`)
            }

        }

        if (node.importClause?.isTypeOnly) {
            types.add(path)
        } else if (group !== 0 && types.has(path)) {
            report(node, '#6  Put the regular import before the type-only import from this path.')
        }

        checkBindings(node, report)
        seen.add(bucket)
        previous = entry

    }

    const last = previous.node
    const next = source.statements[source.statements.indexOf(last) + 1]
    const after = ts.getLeadingCommentRanges(source.text, last.end)?.[0]?.pos ?? next?.getStart(source)

    if (after !== undefined && line(after) - line(last.end) !== 2) {
        report(last, '#4  Leave one blank line after the final import.')
    }

}
