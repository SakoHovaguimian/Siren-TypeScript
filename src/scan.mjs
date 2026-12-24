import ts from 'typescript'

import { checkBlockLayout } from './block-layout.mjs'
import { checkClass } from './class-layout.mjs'
import { checkCodeSpacing } from './code-spacing.mjs'
import { checkControllerErrors } from './controller-errors.mjs'
import { createDiagnostics } from './diagnostics.mjs'
import { checkPrismaFields, checkZodFields } from './field-order.mjs'
import { checkProjectText } from './file-layout.mjs'
import { checkImports } from './imports.mjs'
import { checkInterface } from './interface-layout.mjs'
import { checkMigrations } from './migrations.mjs'
import { checkClientImports } from './next-boundaries.mjs'
import { obeliskHelpers, projectPath } from './project.mjs'
import { checkReactLists } from './react-lists.mjs'
import { checkSource } from './source.mjs'

export function scanProject(project, selection) {

    const { root, program, presets, codeFiles, textFiles, schema } = project
    const checker = program.getTypeChecker()
    const diagnostics = createDiagnostics(selection)
    const obelisk = presets.has('obelisk')
    const react = selection.acceptsRule(104)
    const next = selection.acceptsRule(105)
    const modules = []
    const frontendOnly = selection.rules.every(item => item.rule === 104 || item.rule === 105)
    const { helpers, sendError } = obelisk ? obeliskHelpers(root, program) : { helpers: new Set() }

    const counts = {
        files: 0,
        calls: 0,
        catches: 0,
        queries: 0,
        filters: 0,
        annotations: 0,
        exports: 0,
        fields: 0,
        names: 0,
        tags: 0,
        enums: 0,
        requiredMarks: 0,
        userObjects: 0,
        schedules: 0,
    }

    if (react) {
        counts.listRenderers = 0
    }

    const context = {
        checker,
        presets,
        helpers,
        counts,
        classes: [],
        fieldWrites: new Map(),
        interfaces: [],
        methods: new Map(),
        schemaKinds: new Map(),
        shapes: [],
    }

    function checkCode(path) {

        const file = projectPath(root, path)
        const source = program.getSourceFile(path)

        if (!source) {
            throw new Error(`Cannot read ${file}.`)
        }

        counts.files++
        const location = offset => source.getLineAndCharacterOfPosition(offset)

        function report(node, message) {

            const { line, character } = location(node.getStart(source))
            diagnostics.add(file, line + 1, message, character + 1)

        }

        function review(node, message) {

            const { line, character } = location(node.getStart(source))
            diagnostics.add(file, line + 1, message, character + 1, true)

        }

        const errors = program.getSyntacticDiagnostics(source)

        if (errors.length) {

            for (const error of errors) {

                const { line, character } = location(error.start ?? 0)
                const message = ts.flattenDiagnosticMessageText(error.messageText, '\n')
                diagnostics.add(file, line + 1, `TS${error.code}  ${message}`, character + 1)

            }

            return

        }

        if (react && source.languageVariant === ts.LanguageVariant.JSX) {
            counts.listRenderers += checkReactLists(source, root, checker, review)
        }

        if (next) {
            modules.push({ source, review })
        }

        if (frontendOnly) {
            return
        }

        checkImports(source, file, presets, report)
        checkBlockLayout(source, source.text.split('\n'), presets, report)
        checkCodeSpacing(source, context, (line, message, column) => diagnostics.add(file, line, message, column))

        if (sendError) {
            checkControllerErrors(source, file, checker, sendError, counts, report)
        }

        checkSource(source, file, context, report, review)

    }

    for (const path of codeFiles) {
        checkCode(path)
    }

    if (next) {
        Object.assign(counts, checkClientImports(modules, root, checker))
    }

    // Declarations may precede their callers, route registrations or field writes.
    for (const { call, options, report, review } of context.shapes) {
        checkZodFields(context, call, options, report, review)
    }

    for (const { node, report, review } of context.interfaces) {
        checkInterface(node, context.methods, report, review)
    }

    for (const { node, report } of context.classes) {
        checkClass(node, checker, context.fieldWrites, report)
    }

    let models = 0
    let base

    for (const path of textFiles) {

        const text = ts.sys.readFile(path)
        const file = projectPath(root, path)

        if (text === undefined) {
            throw new Error(`Cannot read ${file}.`)
        }

        checkProjectText(file, text, (line, message) => diagnostics.add(file, line, message))

        if (path === schema) {

            models = checkPrismaFields(
                path,
                (line, message) => diagnostics.add(file, line, message),
                (line, message) => diagnostics.add(file, line, message, 1, true)
            )

        }

    }

    if (obelisk) {

        try {
            base = checkMigrations(root, diagnostics.add)
        } catch (error) {

            diagnostics.add('prisma/migrations', 1, '#57  Could not compare migration history. ' + error.message)
            base = 'unavailable'

        }

    }

    const coverage = {
        ...counts,
        textFiles: textFiles.length,
        classes: context.classes.length,
        interfaces: context.interfaces.length,
        methods: context.methods.size,
        models,
        base,
    }

    return { coverage, findings: diagnostics.findings() }

}
