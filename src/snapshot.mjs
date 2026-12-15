import { randomUUID } from 'node:crypto'
import { lstatSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import catalog from './rules.json' with { type: 'json' }

function directory(root) {

    let folder = root

    for (const name of ['.build', 'siren', 'report']) {

        folder = join(folder, name)
        const entry = lstatSync(folder, { throwIfNoEntry: false })

        if (!entry) {
            mkdirSync(folder)
        } else if (!entry.isDirectory()) {
            throw new Error(`Expected a report directory at ${folder}.`)
        }

    }

    return folder

}

function save(folder, name, contents) {

    const temporary = join(folder, randomUUID())
    writeFileSync(temporary, contents, { flag: 'wx' })
    renameSync(temporary, join(folder, name))

}

function excerpts(project, findings) {

    const context = Object.create(null)
    const byPath = Map.groupBy(findings, finding => finding.path)

    for (const [path, items] of byPath) {

        const file = join(project.root, path)
        const source = project.program.getSourceFile(file)
        context[path] = {}

        if (!source && !project.textFiles.includes(file)) {
            continue
        }

        const text = source?.text ?? readFileSync(file, 'utf8')
        const lines = text.split('\n')

        for (const { line } of items) {

            for (let index = Math.max(1, line - 1); index <= Math.min(lines.length, line + 1); index++) {
                context[path][index] = lines[index - 1]
            }

        }

    }

    return context

}

export function writeReport(project, result) {

    const folder = directory(project.root)
    const template = readFileSync(new URL('./viewer.html', import.meta.url), 'utf8')
    const grouped = Map.groupBy(result.findings, finding => finding.rule)
    const rules = []

    for (const item of catalog) {

        const { rule, title, decision, mode } = item

        if (!result.rules.includes(rule) && !grouped.has(rule)) {
            continue
        }

        const findings = grouped.get(rule) ?? []
        const errors = findings.filter(finding => finding.severity === 'error').length

        rules.push({
            rule,
            code: rule ? String(rule).padStart(2, '0') : 'TS',
            title,
            decision,
            mode,
            errors,
            reviews: findings.length - errors,
        })

    }

    const context = excerpts(project, result.findings)

    const data = {
        ...result,
        rules,
        context,
    }

    const json = JSON.stringify(data).replaceAll('<', '\\u003c')
    const html = template.replace('__REPORT_JSON__', () => json)
    const csv = ['Rule,Subject,Violations,Reviews']
    const table = ['# Siren TypeScript', '', '| Rule | Subject | Violations | Reviews |', '|---|---|---:|---:|']

    for (const { code, title, errors, reviews } of rules) {

        csv.push(`${code},"${title.replaceAll('"', '""')}",${errors},${reviews}`)
        table.push(`| ${code} | ${title} | ${errors} | ${reviews} |`)

    }

    save(folder, 'by-rule.md', table.join('\n') + '\n')
    save(folder, 'rules.csv', csv.join('\n') + '\n')
    save(folder, 'findings.json', JSON.stringify(result, null, 2) + '\n')
    save(folder, 'index.html', html)

    return join(folder, 'index.html')

}
