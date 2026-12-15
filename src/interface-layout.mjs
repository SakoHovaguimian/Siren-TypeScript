import ts from 'typescript'

import { isWrapped } from './signature-layout.mjs'

const verbs = ['get', 'post', 'put', 'patch', 'delete']

function visitCalls(node, callback) {

    if (ts.isCallExpression(node)) {
        callback(node)
    }

    ts.forEachChild(node, child => visitCalls(child, callback))

}

// Map actual Hono routes to interface declarations through the typed controller call.
export function recordRoute(checker, registration, methods) {

    const [route, handler] = registration.arguments

    if (!route || !handler || (!ts.isArrowFunction(handler) && !ts.isFunctionExpression(handler))) {
        return
    }

    const method = checker.getTypeOfPropertyOfType(checker.getTypeAtLocation(route), 'method')?.value

    if (!verbs.includes(method)) {
        return
    }

    visitCalls(handler.body, call => {

        const controller = checker.getResolvedSignature(call)?.declaration

        if (!controller || !ts.isMethodDeclaration(controller) || !controller.body ||
            !controller.getSourceFile().fileName.includes('/controllers/')) {
            return
        }

        visitCalls(controller.body, service => {

            const target = service.expression

            if (!ts.isPropertyAccessExpression(target) || !ts.isPropertyAccessExpression(target.expression) ||
                target.expression.expression.kind !== ts.SyntaxKind.ThisKeyword) {
                return
            }

            const signature = checker.getResolvedSignature(service)?.declaration

            if (!signature || !ts.isMethodSignature(signature) || !ts.isInterfaceDeclaration(signature.parent)) {
                return
            }

            if (!methods.has(signature)) {
                methods.set(signature, new Set())
            }

            methods.get(signature).add(method)

        })

    })

}

function uniqueMethod(methods, member) {

    const matches = methods.get(member)
    return matches?.size === 1 ? matches.values().next().value : undefined

}

function methodGroup(methods, members, index) {

    const matches = methods.get(members[index])

    if (!matches || matches.size === 1) {
        return uniqueMethod(methods, members[index])
    }

    // Only use independently routed neighbors. Inferred groups must not
    // become evidence for a second ambiguous method.
    const left = uniqueMethod(methods, members[index - 1])
    const right = uniqueMethod(methods, members[index + 1])
    const first = left ? verbs.indexOf(left) : 0
    const last = right ? verbs.indexOf(right) : verbs.length - 1
    const candidates = verbs.slice(first, last + 1).filter(verb => matches.has(verb))

    if (candidates.length === 1 && (candidates[0] === left || candidates[0] === right)) {
        return candidates[0]
    }

}

export function checkInterface(node, methods, report, review) {

    if (!node.members.length) {
        return
    }

    const source = node.getSourceFile()
    const lines = source.text.split('\n')
    const open = source.getLineAndCharacterOfPosition(node.members.pos).line
    const close = source.getLineAndCharacterOfPosition(node.end).line
    const hasMethods = node.members.some(ts.isMethodSignature)
    const fieldsOnly = node.members.every(member => ts.isPropertySignature(member) || ts.isIndexSignatureDeclaration(member))

    if (hasMethods || fieldsOnly) {

        const expected = hasMethods ? 1 : 0
        let first = open + 1
        let last = close - 1

        while (first < close && !lines[first].trim()) {
            first++
        }

        while (last > open && !lines[last].trim()) {
            last--
        }

        if (first - open - 1 !== expected || close - last - 1 !== expected) {

            report(node.name, hasMethods
                ? '#60  Leave one blank line inside each interface brace.'
                : '#60  Remove padding inside data-only interface braces.')

        }

    }

    const groups = node.members.map((member, index) => methodGroup(methods, node.members, index))
    let previousVerb

    for (const [index, member] of node.members.entries()) {

        const verb = groups[index]

        if (!verb) {

            if (methods.has(member)) {
                review(member, '#58  Several route verbs use this method. Confirm its main group.')
            }

            continue

        }

        if (previousVerb && verbs.indexOf(verb) < verbs.indexOf(previousVerb)) {
            report(member, `#58  Put ${verb.toUpperCase()} methods before ${previousVerb.toUpperCase()} methods.`)
        }

        previousVerb = verb
        const previous = node.members[index - 1]
        const adjacentVerb = groups[index - 1]

        if (!adjacentVerb || isWrapped(previous, source) || isWrapped(member, source)) {
            continue
        }

        // A documentation block stays attached to the following method.
        const comments = ts.getLeadingCommentRanges(source.text, member.pos)
        const start = comments?.[0]?.pos ?? member.getStart(source)
        const gap = source.text.slice(previous.end, start).split('\n').slice(1, -1).filter(line => !line.trim()).length

        if (verb === adjacentVerb && gap !== 0) {
            report(member, '#59  Remove the blank line between methods in the same group.')
        } else if (verb !== adjacentVerb && gap !== 1) {
            report(member, '#59  Leave one blank line between method groups.')
        }

    }

}
