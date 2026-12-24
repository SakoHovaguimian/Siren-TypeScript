import ts from 'typescript'

import { recordFieldWrite } from './class-layout.mjs'
import { recordSchemaArguments } from './field-order.mjs'
import { recordRoute } from './interface-layout.mjs'
import { checkMark, checkSchedule, requiresMark } from './mark-headers.mjs'
import { checkObjectLayout } from './object-layout.mjs'
import { checkResults } from './results.mjs'
import { checkEnumDefinition, checkEnumModel, checkModelTypes, checkOpenAPIName, checkSchemaDependencies, checkTextBoolean } from './schema-rules.mjs'

const logicalKeys = new Set(['AND', 'OR', 'NOT'])

function isPlainValue(value) {

    if (ts.isPropertyAccessExpression(value)) {
        return isPlainValue(value.expression)
    }

    if (ts.isPrefixUnaryExpression(value)) {

        return (value.operator === ts.SyntaxKind.MinusToken || value.operator === ts.SyntaxKind.PlusToken) &&
            ts.isNumericLiteral(value.operand)

    }

    return ts.isIdentifier(value) || ts.isStringLiteralLike(value) || ts.isNumericLiteral(value) ||
        ts.isBigIntLiteral(value) || value.kind === ts.SyntaxKind.ThisKeyword ||
        value.kind === ts.SyntaxKind.TrueKeyword || value.kind === ts.SyntaxKind.FalseKeyword ||
        value.kind === ts.SyntaxKind.NullKeyword

}

function isPlainFilter(field) {

    if (!field.name || ts.isComputedPropertyName(field.name) || logicalKeys.has(field.name.text)) {
        return false
    }

    return ts.isShorthandPropertyAssignment(field) ||
        (ts.isPropertyAssignment(field) && isPlainValue(field.initializer))

}

export function checkSource(source, file, context, report, review) {

    const { checker, classes, interfaces, methods, fieldWrites, counts, presets } = context
    const obelisk = presets.has('obelisk')
    const zod = presets.has('zod')
    const hono = presets.has('hono')
    const prisma = presets.has('prisma')
    const checkOrder = file !== 'src/config/env.ts'
    const lines = source.text.split('\n')
    const annotatedChains = new Set()
    const prismaLayouts = new Set()
    const enumDeclarations = []
    const position = offset => source.getLineAndCharacterOfPosition(offset)
    const line = node => position(node.getStart(source)).line
    const indent = node => lines[line(node)].match(/^\s*/)[0]

    function checkOptions(call, options) {

        if (!options.properties.length) {
            return
        }

        counts.queries++
        prismaLayouts.add(options)
        let previous = line(options)

        if (previous !== position(call.expression.end).line) {
            report(options, '#35  Open the Prisma options object beside the query method.')
        }

        for (const entry of options.properties) {

            if (line(entry) <= previous) {
                report(entry, '#35  Put each top-level Prisma option on its own line.')
            }

            previous = position(entry.end).line

            if (ts.isPropertyAssignment(entry) && entry.name.text === 'where') {
                checkWhere(entry)
            }

        }

        if (position(options.end).line === previous) {
            report(options.getLastToken(source), '#35  Close the options object below the last option.')
        }

    }

    function checkWhere(option) {

        const where = ts.skipOuterExpressions(option.initializer)

        if (!ts.isObjectLiteralExpression(where) || !where.properties.length) {
            return
        }

        counts.filters++
        prismaLayouts.add(where)
        const close = position(where.end).line

        if (where.properties.length <= 2 && where.properties.every(isPlainFilter)) {

            if (line(option) !== close) {
                report(option, '#36  Keep one or two plain filters on the same line as where.')
            }

            return

        }

        let previous = line(where)

        for (const field of where.properties) {

            if (line(field) <= previous) {

                report(field, '#36  Start each filter on its own line inside where.')
                return

            }

            previous = position(field.end).line

        }

        if (previous === close) {
            report(where, '#36  Move the closing brace below the last filter.')
        }

    }

    function checkAnnotation(call) {

        counts.annotations++
        const method = call.expression

        const dot = method.getChildren(source).find(token =>
            token.kind === ts.SyntaxKind.DotToken || token.kind === ts.SyntaxKind.QuestionDotToken
        )

        const start = position(dot.getStart(source))

        if (start.line <= position(method.expression.end).line || line(method.name) !== start.line ||
            start.character !== indent(dot).length) {
            report(dot, '#38  Start .openapi on its own line.')
        }

        const chain = outerExpression(call)

        if (annotatedChains.has(chain)) {
            report(dot, '#41  Combine the schema name and details in one .openapi call.')
        }

        annotatedChains.add(chain)
        const name = call.arguments[0]

        if (name && ts.isStringLiteralLike(name)) {

            counts.names++
            checkOpenAPIName(name, report, review)

        }

        const owner = chain.parent

        if (ts.isVariableDeclaration(owner) && ts.isVariableStatement(owner.parent.parent) &&
            ts.getModifiers(owner.parent.parent)?.some(token => token.kind === ts.SyntaxKind.ExportKeyword)) {

            counts.exports++

            if (indent(dot) !== indent(owner.parent.parent)) {
                report(dot, '#39  Line up the .openapi dot with export.')
            }

        }

        if (!ts.isPropertyAssignment(owner)) {
            return
        }

        counts.fields++
        const fieldIndent = indent(owner)

        if (indent(dot) !== fieldIndent + '    ') {
            report(dot, '#40  Indent .openapi one level deeper than the field.')
        }

        const closing = call.getLastToken(source)

        if (line(closing) > start.line && indent(closing) !== indent(dot)) {
            report(closing, '#40  Align the closing line with the .openapi dot.')
        }

    }

    // Follow a single chain. A field, argument or new declaration starts a different one.
    function outerExpression(call) {

        let chain = call

        while (chain.parent.expression === chain) {
            chain = chain.parent
        }

        return chain

    }

    function checkTags(options) {

        for (const field of options.properties) {

            if (!ts.isPropertyAssignment(field) || field.name.text !== 'tags') {
                continue
            }

            const tags = ts.skipOuterExpressions(field.initializer)

            if (!ts.isArrayLiteralExpression(tags)) {
                continue
            }

            for (const tag of tags.elements) {

                if (ts.isStringLiteralLike(tag)) {

                    counts.tags++
                    checkOpenAPIName(tag, report, review)

                }

            }

        }

    }

    function checkCall(call) {

        // Use the resolved declaration to distinguish Zod, Hono and unrelated APIs.
        const signature = checker.getResolvedSignature(call)
        const declaration = signature?.declaration
        const owner = declaration?.parent

        if (zod && declaration?.typeParameters?.length && !declaration.getSourceFile().isDeclarationFile) {
            recordSchemaArguments(context, signature)
        }

        if (obelisk && checkSchedule(call, declaration, lines, report)) {
            counts.schedules++
        }

        if (obelisk && declaration?.name?.text === 'getUserFromContext' &&
            declaration.getSourceFile().fileName.endsWith('/app/http/requestContext.ts')) {

            // Only whole-object bindings have an unconditional name. Agents review ID comparisons.
            let value = call

            while (ts.isOuterExpression(value.parent)) {
                value = value.parent
            }

            const binding = value.parent
            let name

            if ((ts.isVariableDeclaration(binding) || ts.isParameter(binding)) && binding.initializer === value) {
                name = binding.name
            } else if (ts.isBinaryExpression(binding) && binding.right === value &&
                binding.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
                name = binding.left
            }

            if (name && ts.isIdentifier(name)) {

                counts.userObjects++

                if (name.text !== 'userData') {
                    report(name, '#63  Name the full signed-in user userData.')
                }

            }

        }

        if (ts.isPropertyAccessExpression(call.expression) && call.expression.name.text === 'openapi') {

            if (zod && owner?.name?.text === 'ZodType') {
                checkAnnotation(call)
            } else if (hono && declaration?.getSourceFile().fileName.includes('/@hono/zod-openapi/')) {
                recordRoute(checker, call, methods)
            }

            return

        }

        if (zod && declaration?.getSourceFile().fileName.includes('/zod/')) {
            checkTextBoolean(call, file, report, review)
        }

        if (zod && ['_enum', 'enum', 'nativeEnum'].includes(declaration?.name?.text) &&
            declaration.getSourceFile().fileName.includes('/zod/')) {

            counts.enums++
            const binding = outerExpression(call).parent

            if (ts.isVariableDeclaration(binding) && ts.isIdentifier(binding.name) &&
                ts.isVariableStatement(binding.parent.parent) && binding.parent.parent.parent === source) {

                enumDeclarations.push(binding)
                checkEnumDefinition(call, binding, report)

            } else {
                report(call, '#45  Replace the inline enum with a named enum schema.')
            }

            return

        }

        const options = call.arguments[0] && ts.skipOuterExpressions(call.arguments[0])

        if (!options || !ts.isObjectLiteralExpression(options)) {
            return
        }

        if (hono && owner?.name?.text === 'createRoute' && declaration.getSourceFile().fileName.includes('/@hono/zod-openapi/')) {
            checkTags(options)
        }

        if (zod && checkOrder && declaration?.getSourceFile().fileName.includes('/zod/')) {
            context.shapes.push({ call, options, report, review })
        }

        if (!prisma || !owner?.name?.text?.endsWith('Delegate') || !owner.getSourceFile().fileName.includes('/generated/prisma/')) {
            return
        }

        checkOptions(call, options)

    }

    function visit(node) {

        checkResults(node, context, report, review)

        if (obelisk && node !== source && requiresMark(file, node)) {

            counts.requiredMarks++
            checkMark(node, lines, report)

        }

        if ((hono || prisma || zod) && ts.isCallExpression(node)) {
            checkCall(node)
        } else if (ts.isObjectLiteralExpression(node)) {
            checkObjectLayout(node, context, prismaLayouts, report)
        } else if (zod && ts.isTypeReferenceNode(node)) {
            checkModelTypes(node, file, checker, report)
        } else if (ts.isInterfaceDeclaration(node)) {
            interfaces.push({ node, report, review })
        } else if (ts.isClassLike(node)) {
            classes.push({ node, report })
        } else if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
            recordFieldWrite(node, checker, fieldWrites)
        }

        ts.forEachChild(node, visit)

    }

    visit(source)

    if (zod) {
        checkSchemaDependencies(source, checker, report)
    }

    if (enumDeclarations.length) {
        checkEnumModel(source, enumDeclarations, checker, report, review)
    }

}
