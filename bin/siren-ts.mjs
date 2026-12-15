#!/usr/bin/env node
import { realpathSync } from 'node:fs'
import { parseArgs } from 'node:util'

import metadata from '../package.json' with { type: 'json' }
import { loadProject } from '../src/project.mjs'
import { scanProject } from '../src/scan.mjs'
import { selectInputs } from '../src/selection.mjs'
import { writeReport } from '../src/snapshot.mjs'
import { printResult } from '../src/terminal.mjs'

const help = `Siren TypeScript · Read-only TypeScript and JavaScript linting

Usage: siren-ts [options]

  --root <path>      Project directory (defaults to the current directory)
  --rule <ids>       Show specific rules, e.g. 35,36 (repeatable)
  --file <path>      Show findings for one file or directory (repeatable)
  --reviews          Expand nonblocking review notes
  --format <name>    pretty, summary, diagnostics or json
  --report           Write an offline report in .build/siren/report
  --help             Show this help
  --version          Show the installed version

Exit codes: 0 passed, 1 violations, 2 incomplete scan.`

function run() {

    const { values } = parseArgs({
        options: {
            root: {
                type: 'string',
                default: process.cwd(),
            },
            rule: {
                type: 'string',
                multiple: true,
            },
            file: {
                type: 'string',
                multiple: true,
            },
            reviews: {
                type: 'boolean',
            },
            format: {
                type: 'string',
                default: 'pretty',
            },
            report: {
                type: 'boolean',
            },
            help: {
                type: 'boolean',
                short: 'h',
            },
            version: {
                type: 'boolean',
                short: 'v',
            },
        },
    })

    if (values.help || values.version) {

        console.log(values.help ? help : `siren-ts ${metadata.version}`)
        return 0

    }

    if (!['pretty', 'summary', 'diagnostics', 'json'].includes(values.format)) {
        throw new Error('Choose pretty, summary, diagnostics or json for --format.')
    }

    if (values.report && (values.file || values.rule)) {
        throw new Error('Run --report without --file or --rule to keep a complete snapshot.')
    }

    const project = loadProject(realpathSync(values.root))
    const selection = selectInputs(project, values)
    const { coverage, findings } = scanProject(project, selection)
    const errors = findings.filter(finding => finding.severity === 'error').length

    const result = {
        checker: `siren-ts-${metadata.version}`,
        totals: {
            files: selection.files.length,
            errors,
            reviews: findings.length - errors,
        },
        coverage,
        rules: selection.rules.map(item => item.rule),
        files: selection.files,
        findings,
    }

    if (values.report) {

        const report = writeReport(project, result)
        console.error(`Report  ${report}`)

    }

    printResult(result, values)
    return errors ? 1 : 0

}

try {
    process.exitCode = run()
} catch (error) {

    console.error(`Scan failed. ${error.message}`)
    process.exitCode = 2

}
