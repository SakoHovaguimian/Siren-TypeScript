import ts from 'typescript'

export function checkControllerErrors(source, file, checker, sendError, counts, report) {

    const controller = file.includes('/controllers/')

    function checkCall(node, scope) {

        counts.calls++

        if (node.arguments.length !== 2) {
            report(node, '#33  Pass only context and error to sendError. Put the status on the error.')
        }

        if (scope?.kind === 'try') {
            report(node, '#34  Throw the error here. Call sendError in the controller catch.')
        }

        if (scope?.kind === 'catch') {

            scope.called = true
            const argument = node.arguments[1]

            if (!argument) {
                return
            }

            const error = ts.skipOuterExpressions(argument)

            if (!scope.error || !ts.isIdentifier(error) || checker.getSymbolAtLocation(error) !== scope.error) {
                report(argument, '#34  Pass the original caught error to sendError.')
            }

        }

    }

    function visit(node, scope) {

        // A nested function's errors do not necessarily reach the enclosing catch.
        if (ts.isFunctionLike(node)) {
            scope = undefined
        }

        if (controller && ts.isTryStatement(node)) {

            visit(node.tryBlock, { kind: 'try' })

            if (node.catchClause) {

                const binding = node.catchClause.variableDeclaration?.name

                const handler = {
                    kind: 'catch',
                    error: binding && checker.getSymbolAtLocation(binding),
                    called: false,
                }

                visit(node.catchClause, handler)
                counts.catches++

                if (!handler.called) {
                    report(node.catchClause, '#34  Pass the caught error to sendError(context, error as Error).')
                }

            }

            if (node.finallyBlock) {
                visit(node.finallyBlock, scope)
            }

            return

        }

        // Resolve the helper declaration so aliases work and unrelated methods are ignored.
        if (ts.isCallExpression(node) && checker.getResolvedSignature(node)?.declaration === sendError) {
            checkCall(node, scope)
        }

        ts.forEachChild(node, child => visit(child, scope))

    }

    visit(source)

}
