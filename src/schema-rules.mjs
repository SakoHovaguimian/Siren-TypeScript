import ts from 'typescript'

const acronyms = new Set(['API', 'AI', 'HTTP', 'ID', 'FAQ', 'URL', 'S3'])
const modifiers = new Set(['default', 'optional', 'nullable', 'nullish'])

function resolveDeclaration(name, checker) {

    let symbol = checker.getSymbolAtLocation(name)

    if (symbol?.flags & ts.SymbolFlags.Alias) {
        symbol = checker.getAliasedSymbol(symbol)
    }

    return symbol?.declarations?.[0]

}

export function checkModelTypes(node, file, checker, report) {

    const argument = node.typeArguments?.[0]

    if (!argument) {
        return
    }

    if (ts.isTypeAliasDeclaration(node.parent) && ts.isTypeQueryNode(argument)) {

        const type = resolveDeclaration(node.typeName, checker)

        if (type?.name?.text === 'output' && type.getSourceFile().fileName.includes('/zod/')) {

            const schema = resolveDeclaration(argument.exprName, checker)

            if (schema && schema.getSourceFile() !== node.getSourceFile() &&
                checker.getTypeAtLocation(argument.exprName).getProperty('_zod')) {
                report(node, '#73  Declare this inferred type beside its Zod schema.')
            }

        }

        return

    }

    // Only consuming signatures are unambiguous. The owning model may define named projections.
    if (!/\/(?:repositories|repository|services|controllers)\//.test(file) || /\/models?\//.test(file) ||
        !['Pick', 'Omit', 'NonNullable'].includes(node.typeName.text)) {
        return
    }

    const owner = ts.findAncestor(node, parent => ts.isFunctionLike(parent) || ts.isTypeAliasDeclaration(parent))

    if (!owner || !ts.isFunctionLike(owner) || (owner.body && node.pos >= owner.body.pos)) {
        return
    }

    const utility = resolveDeclaration(node.typeName, checker)

    if (!utility?.getSourceFile().hasNoDefaultLib) {
        return
    }

    let input = argument

    while (ts.isIndexedAccessTypeNode(input)) {
        input = input.objectType
    }

    if (ts.isTypeReferenceNode(input)) {

        const model = resolveDeclaration(input.typeName, checker)?.getSourceFile()

        if (model && !model.isDeclarationFile && /\/src\/.*\bmodels?\//.test(model.fileName)) {
            report(node, '#74  Name this field selection in its model and import the type here.')
        }

    }

}

export function checkSchemaDependencies(source, checker, report) {

    const schemas = new Set()

    for (const statement of source.statements) {

        if (!ts.isVariableStatement(statement)) {
            continue
        }

        for (const declaration of statement.declarationList.declarations) {

            if (declaration.initializer && ts.isIdentifier(declaration.name) &&
                checker.getTypeAtLocation(declaration.name).getProperty('_zod')) {
                schemas.add(declaration)
            }

        }

    }

    for (const schema of schemas) {

        // Only immediate reads depend on declaration order. Lazy callbacks and types can look ahead.
        function visit(node) {

            if (ts.isFunctionLike(node) || ts.isTypeNode(node)) {
                return
            }

            if (ts.isIdentifier(node)) {

                const parent = node.parent

                const symbol = ts.isShorthandPropertyAssignment(parent)
                    ? checker.getShorthandAssignmentValueSymbol(parent)
                    : checker.getSymbolAtLocation(node)

                const dependency = symbol?.valueDeclaration

                if (schemas.has(dependency) && dependency.pos > schema.pos) {
                    report(node, `#56  Declare ${node.text} before ${schema.name.text} uses it.`)
                }

            }

            ts.forEachChild(node, visit)

        }

        visit(schema.initializer)

    }

}

export function checkTextBoolean(call, file, report, review) {

    const method = call.expression

    if (!ts.isPropertyAccessExpression(method)) {
        return
    }

    const choices = call.arguments[0]

    const pair = method.name.text === 'enum' && choices && ts.isArrayLiteralExpression(choices) &&
        choices.elements.length === 2 && choices.elements.every(ts.isStringLiteralLike) &&
        choices.elements.some(item => item.text === 'true') && choices.elements.some(item => item.text === 'false')

    const coercion = method.name.text === 'boolean' && method.expression.name?.text === 'coerce'

    if (!pair && !coercion && method.name.text !== 'stringbool') {
        return
    }

    const textInput = file === 'src/config/env.ts' || /(?:\/query|Query)\.ts$/.test(file) ||
        ts.findAncestor(call, node => ts.isPropertyAssignment(node) && node.name.text === 'query')

    if (textInput) {
        report(call, '#46  Use StringBooleanSchema for lowercase true and false text in queries and environment variables.')
    } else if (pair) {
        review(call, '#46  Check whether these two strings are a text boolean. Preserve intentional literal values.')
    }

}

export function checkEnumDefinition(call, binding, report) {

    // Inspect the declaration chain only. Consumers may set their own defaults and optionality.
    for (let node = call.parent; node !== binding; node = node.parent) {

        if (ts.isPropertyAccessExpression(node) && modifiers.has(node.name.text)) {
            report(node.name, '#46  Set defaults and optionality where the field uses the enum.')
        }

    }

    const array = call.arguments[0]

    if (!array || !ts.isArrayLiteralExpression(array)) {
        return
    }

    const source = call.getSourceFile()
    const line = offset => source.getLineAndCharacterOfPosition(offset).line
    const close = line(array.end)
    const declarationColumn = source.getLineAndCharacterOfPosition(binding.parent.parent.getStart(source)).character
    let previous = line(array.getStart(source))

    if (previous !== line(binding.getStart(source)) || close !== line(call.end)) {
        report(call, '#47  Open the list on the declaration line and close ]) together.')
    }

    for (const item of array.elements) {

        const start = item.getStart(source)

        if (line(start) <= previous || source.getLineAndCharacterOfPosition(start).character <= declarationColumn) {
            report(item, '#47  Give each enum choice its own indented line.')
        }

        previous = line(item.end)

    }

    if (close === previous) {
        report(array.getLastToken(source), '#47  Close the list below the last enum choice.')
    }

}

export function checkOpenAPIName(label, report, review) {

    for (const word of label.text.split('-')) {

        const upper = word.toUpperCase()

        if (acronyms.has(upper)) {

            if (word !== upper) {
                report(label, `#42  Spell ${word} as ${upper} in the OpenAPI label.`)
            }

            continue

        }

        if (/^[A-Z][a-z0-9]*$/.test(word)) {
            continue
        }

        const joinedAcronym = [...acronyms].some(acronym =>
            (word.startsWith(acronym) && /^[A-Z][a-z]/.test(word.slice(acronym.length))) ||
            (word.endsWith(acronym) && /[a-z]/.test(word.slice(0, -acronym.length)))
        )

        if (joinedAcronym) {
            report(label, '#42  Separate the acronym from the next or previous word with a hyphen.')
        } else if (/^[A-Z][A-Z0-9]+$/.test(word) || /^[A-Z]{2,}[a-z]/.test(word) || /^[A-Z][a-z]+[A-Z]{2,}$/.test(word)) {
            review(label, `#42  Confirm the unfamiliar acronym or brand spelling "${word}".`)
        } else {
            report(label, '#42  Capitalize each word and separate words with hyphens.')
        }

    }

}

function isExported(statement) {

    const exported = ts.getModifiers(statement)?.some(token => token.kind === ts.SyntaxKind.ExportKeyword)
    return exported

}

function refersToSchema(type, name) {

    if (ts.isTypeQueryNode(type)) {
        return ts.isIdentifier(type.exprName) && type.exprName.text === name
    }

    const nested = ts.forEachChild(type, child => refersToSchema(child, name))
    return nested

}

export function checkEnumModel(source, enums, checker, report, review) {

    const [schema, second] = enums
    const name = schema.name.text
    const baseName = name.replace(/(Schema|Enum)$/, '')

    if (second) {
        report(second.name, '#44  Keep each independent enum in a separate model file.')
    }

    if (!/[/\\]models?[/\\]/.test(source.fileName) || !isExported(schema.parent.parent)) {
        report(schema.name, '#44  Export the enum schema from its own model file.')
    }

    let hasType = false
    let runtimeEnum

    for (const statement of source.statements) {

        if (ts.isEnumDeclaration(statement)) {
            runtimeEnum = statement
        }

        if (ts.isTypeAliasDeclaration(statement) && (statement.name.text === baseName || refersToSchema(statement.type, name))) {
            hasType = true
        }

        if (!ts.isVariableStatement(statement)) {
            continue
        }

        for (const other of statement.declarationList.declarations) {

            if (enums.includes(other) || !other.initializer) {
                continue
            }

            // Direct subsets are derived from this enum. Other schema definitions belong elsewhere.
            const value = ts.skipOuterExpressions(other.initializer)

            if (ts.isCallExpression(value) && ts.isPropertyAccessExpression(value.expression) &&
                ['extract', 'exclude'].includes(value.expression.name.text) && value.expression.expression.getText(source) === name) {
                continue
            }

            if (checker.getTypeAtLocation(other.name).getProperty('_zod')) {
                report(other.name, '#44  Move the independent schema out of the enum model file.')
            }

        }

    }

    if (runtimeEnum) {
        review(runtimeEnum.name, '#44  Verify the runtime enum is needed and preserves the accepted values.')
    } else if (!hasType) {
        report(schema.name, '#44  Keep the enum type in the same model file. Prefer z.infer.')
    }

}
