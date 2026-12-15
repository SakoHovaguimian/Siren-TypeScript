import ts from 'typescript'

function checkInputs(ctor, source, lines, report) {

    for (const input of ctor.parameters) {

        if (ts.isParameterPropertyDeclaration(input, ctor)) {
            report(input, '#61  Declare the field above the constructor and assign the input inside.')
        }

    }

    if (ctor.parameters.length < 2) {
        return
    }

    const line = node => source.getLineAndCharacterOfPosition(node.getStart(source)).line
    const indent = node => lines[line(node)].match(/^\s*/)[0].length
    const tokens = ctor.getChildren(source)
    const open = tokens.find(node => node.kind === ts.SyntaxKind.OpenParenToken)
    const close = tokens.find(node => node.kind === ts.SyntaxKind.CloseParenToken)
    const width = indent(ctor)
    const expected = width + 4
    const keyword = tokens.find(node => node.kind === ts.SyntaxKind.ConstructorKeyword)

    if (open.getStart(source) !== keyword.end || !lines[line(open)].trimEnd().endsWith('(')) {
        report(ctor, '#62  End the constructor line with constructor(.')
    }

    let previous = line(open)

    for (const input of ctor.parameters) {

        if (line(input) <= previous || indent(input) !== expected ||
            lines.slice(previous + 1, line(input)).some(row => !row.trim())) {
            report(input, '#62  Put each input on a new line indented one step.')
        }

        previous = source.getLineAndCharacterOfPosition(input.end).line

    }

    if (ctor.parameters.hasTrailingComma) {
        report(ctor.parameters.at(-1), '#62  Remove the final constructor input comma.')
    }

    if (line(close) <= previous || indent(close) !== width || !lines[line(close)].trimStart().startsWith(')') ||
        lines.slice(previous + 1, line(close)).some(row => !row.trim())) {
        report(close, '#62  Align the closing parenthesis with the constructor on its own line.')
    }

}

// Count writes to each resolved declaration across files, including updates from other classes.
export function recordFieldWrite(node, checker, writes) {

    if (!ts.isAssignmentTarget(node)) {
        return
    }

    const field = checker.getSymbolAtLocation(node.name ?? node.argumentExpression)?.valueDeclaration

    if (field && ts.isPropertyDeclaration(field)) {
        writes.set(field, (writes.get(field) ?? 0) + 1)
    }

}

function checkStores(ctor, checker, writes, report) {

    const derived = ctor.parent.heritageClauses?.some(clause => clause.token === ts.SyntaxKind.ExtendsKeyword)
    let ready = !derived

    for (const statement of ctor.body.statements) {

        if (!ts.isExpressionStatement(statement)) {
            continue
        }

        const expression = statement.expression

        if (ts.isCallExpression(expression) && expression.expression.kind === ts.SyntaxKind.SuperKeyword) {

            ready = true
            continue

        }

        if (!ts.isBinaryExpression(expression) || expression.operatorToken.kind !== ts.SyntaxKind.EqualsToken) {
            continue
        }

        const target = expression.left

        if (!ts.isPropertyAccessExpression(target) || target.expression.kind !== ts.SyntaxKind.ThisKeyword) {
            continue
        }

        const value = ts.skipOuterExpressions(expression.right)

        if (!ts.isIdentifier(value) || !ctor.parameters.includes(checker.getSymbolAtLocation(value)?.valueDeclaration)) {
            continue
        }

        if (!ready) {
            report(target, '#61  Call super() before assigning a stored input.')
        }

        const field = checker.getSymbolAtLocation(target.name)?.valueDeclaration

        if (!field || !ts.isPropertyDeclaration(field) || field.parent !== ctor.parent) {
            // Inherited fields and setters need no new declaration.
            continue
        }

        if (field.pos > ctor.pos) {
            report(field.name, '#61  Move the stored field above its constructor.')
        }

        if (writes.get(field) === 1 && !field.initializer && !field.modifiers?.some(m => m.kind === ts.SyntaxKind.ReadonlyKeyword)) {
            report(field.name, '#69  Mark this fixed constructor dependency readonly.')
        }

    }

}

export function checkClass(node, checker, writes, report) {

    const source = node.getSourceFile()
    const lines = source.text.split('\n')
    const line = offset => source.getLineAndCharacterOfPosition(offset).line
    const header = line((node.name ?? node).getStart(source))

    for (const clause of node.heritageClauses ?? []) {

        if (line(clause.getStart(source)) !== header) {
            report(clause, `#65  Keep extends and implements on the class name's line.`)
        }

    }

    if (!node.members.length) {
        return
    }

    const open = line(node.members.pos)
    const close = line(node.end)

    if (close - open < 4 || lines[open + 1].trim() || !lines[open + 2].trim() ||
        lines[close - 1].trim() || !lines[close - 2].trim()) {
        report(node.name ?? node, '#66  Leave exactly one blank line inside each class brace.')
    }

    for (const member of node.members) {

        if (ts.isConstructorDeclaration(member)) {

            checkInputs(member, source, lines, report)

            if (member.body) {
                checkStores(member, checker, writes, report)
            }

        } else if (ts.isPropertyDeclaration(member) && member.name.text === 'serviceName') {

            const end = line(member.end)

            if (end + 1 >= close || lines[end + 1].trim() || !lines[end + 2].trim()) {
                report(member.name, '#68  Leave one blank line after serviceName.')
            }

        }

    }

}
