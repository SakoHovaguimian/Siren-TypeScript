import { color, count, heading, printFindings } from './report.mjs'
import catalog from './rules.json' with { type: 'json' }

function printCoverage(result) {

    const { coverage, totals } = result
    const muted = value => color(process.stdout, value, '156;174;198')
    const dot = muted('  ·  ')

    const active = new Set(result.findings.map(item => item.rule))
    const selected = coverage.files + coverage.textFiles === totals.files ? '' : dot + totals.files + ' selected'
    const files = coverage.textFiles ? coverage.files + ' code' + dot + coverage.textFiles + ' text' : count(coverage.files, 'code file')

    const rows = [
        heading(process.stdout, 'info', 'SIREN', 'TypeScript'),
        muted('   ├─ Files      ') + files + selected,
    ]

    if (coverage.base || coverage.calls || coverage.methods || coverage.annotations) {

        rows.push(
            muted('   ├─ HTTP       ') + `${coverage.calls} sendError calls${dot}${coverage.catches} controller catches`,
            muted('   ├─ API        ') + `${coverage.methods} routed methods${dot}${coverage.annotations} Zod annotations`
        )

    }

    if (coverage.base || coverage.models || coverage.queries) {
        rows.push(muted('   ├─ Database   ') + `${coverage.queries} Prisma queries${dot}${coverage.models} models`)
    }

    if (coverage.base) {
        rows.push(muted('   ├─ Git        ') + `Migration base ${coverage.base}`)
    }

    if (coverage.listRenderers !== undefined) {
        rows.push(muted('   ├─ React      ') + count(coverage.listRenderers, 'named list renderer'))
    }

    if (coverage.clientEntries !== undefined) {

        const entries = coverage.clientEntries === 1 ? '1 client entry' : coverage.clientEntries + ' client entries'
        rows.push(muted('   ├─ Next.js    ') + entries + dot + count(coverage.serverOnlyModules, 'server-only module'))

    }

    if (coverage.classes || coverage.interfaces || coverage.requiredMarks) {

        const marks = coverage.base ? dot + coverage.requiredMarks + ' MARK headers' : ''
        const classes = coverage.classes === 1 ? '1 class' : coverage.classes + ' classes'
        rows.push(muted('   ├─ Structure  ') + classes + dot + count(coverage.interfaces, 'interface') + marks)

    }

    rows.push(muted('   ╰─ Rules      ') + `${result.rules.length} enabled${dot}${active.size} with findings`)
    console.log(rows.join('\n') + '\n')

}

function ruleCode(rule) {
    return rule ? `#${rule}` : 'Syntax'
}

function summary(findings) {

    const counts = new Map()

    for (const { rule, severity } of findings) {

        const totals = counts.get(rule) ?? { error: 0, review: 0 }
        totals[severity]++
        counts.set(rule, totals)

    }

    for (const rule of [...counts.keys()].sort((a, b) => a - b)) {

        const { error, review } = counts.get(rule)
        const subject = catalog[rule].title.padEnd(31)
        const entries = []

        if (error) {
            entries.push(count(error, 'violation'))
        }

        if (review) {
            entries.push(count(review, 'review'))
        }

        console.log(`   ${ruleCode(rule).padEnd(6)} ${subject}  ${entries.join('  ·  ')}`)

    }

}

function location(finding) {

    const { path, line, column, rule } = finding
    const message = rule ? `#${rule}  ${finding.message}` : finding.message

    return {
        file: path,
        line,
        column,
        message,
    }

}

export function printResult(result, options) {

    const { findings, totals } = result

    if (options.format === 'json') {

        console.log(JSON.stringify(result, null, 2))
        return

    }

    const violations = count(totals.errors, 'violation')
    const reviews = count(totals.reviews, 'non-blocking review')
    const status = `${violations}  ·  ${reviews}`

    if (options.format === 'diagnostics') {

        for (const finding of findings) {

            const { file, line, column, message } = location(finding)
            console.log(`${file}:${line}:${column}: ${finding.severity}: ${message}`)

        }

        console.error(status)
        return

    }

    printCoverage(result)

    if (options.format === 'summary') {
        summary(findings)
    } else {

        if (totals.errors) {

            const errors = findings.filter(item => item.severity === 'error')
            printFindings(errors.map(location), 'error', 'ERRORS', violations)
            console.log(color(process.stdout, '   Violations by rule', '239;243;253', true))
            summary(errors)
            console.log()

        }

        if (totals.reviews) {

            const notes = findings.filter(item => item.severity === 'review')

            if (options.reviews || options.rule || options.file) {
                printFindings(notes.map(location), 'review', 'REVIEW', reviews)
            } else {

                summary(notes)
                console.log('   Run siren-ts --reviews for locations and suggestions.')

            }

        }

    }

    const level = totals.errors ? 'error' : 'success'
    const label = totals.errors ? 'FAIL' : 'PASS'
    console.log(heading(process.stdout, level, label, status) + '\n')

}
