import ts from 'typescript'

import { isArrayType } from './array-type.mjs'

const arrayMethods = new Set(['map', 'flatMap', 'filter', 'find', 'some', 'every', 'reduce'])
const chainMethods = new Set(['then', 'catch', 'finally'])

function methodName(target) {

    if (ts.isPropertyAccessExpression(target)) {
        return target.name.text
    }

    if (ts.isElementAccessExpression(target) && ts.isStringLiteralLike(target.argumentExpression)) {
        return target.argumentExpression.text
    }

}

function checkLoader(node, report, review) {

    const input = node.arguments[1]

    if (!input || methodName(node.expression) !== 'getOrLoadAndSet') {
        return
    }

    const loader = ts.skipOuterExpressions(input)

    if (!ts.isArrowFunction(loader) && !ts.isFunctionExpression(loader)) {
        return
    }

    if (!ts.isBlock(loader.body)) {

        report(loader, '#16  Give this inline loader a braced body with an explicit return.')
        return

    }

    let returnsValue = false
    let throws = false

    function visit(child) {

        if (ts.isFunctionLike(child) || ts.isClassLike(child)) {
            return
        }

        if (ts.isReturnStatement(child) && child.expression) {
            returnsValue = true
        } else if (ts.isThrowStatement(child)) {
            throws = true
        }

        ts.forEachChild(child, visit)

    }

    visit(loader.body)

    if (!returnsValue && throws) {
        review(loader, '#16  Confirm that the cache loader is intended to throw without returning.')
    } else if (!returnsValue) {
        report(loader, '#16  Return the value from this loader. A nested return belongs to its own function.')
    }

}

function rendersJsx(branch) {

    const value = ts.skipOuterExpressions(branch)
    const result = ts.isArrowFunction(value) ? ts.skipOuterExpressions(value.body) : value

    return ts.isJsxChild(result)

}

function checkChoice(node, report) {

    // A prop or child expression starts a new decision inside the rendered branch.
    const parent = ts.findAncestor(
        node.parent,
        item => ts.isConditionalExpression(item) || ts.isFunctionLike(item) || ts.isJsxChild(item)
    )

    if (parent && ts.isConditionalExpression(parent)) {
        report(node.questionToken, '#24  Replace the nested ternary with ordered if branches.')
    }

    if (rendersJsx(node.whenTrue) || rendersJsx(node.whenFalse)) {
        return
    }

    const source = node.getSourceFile()
    const line = offset => source.getLineAndCharacterOfPosition(offset).line

    if (line(node.getStart(source)) === line(node.end)) {
        return
    }

    function prefix(token) {

        const start = token.getStart(source)
        return source.text.slice(source.getLineStarts()[line(start)], start)

    }

    const question = prefix(node.questionToken)
    const colon = prefix(node.colonToken)

    if (question.trim() || colon.trim() || question !== colon) {
        report(node.questionToken, '#23  Start separate lines with ? and : at the same indentation.')
    }

}

function existingValue(node) {

    const value = ts.skipOuterExpressions(node)

    if (ts.isPropertyAccessExpression(value) || ts.isElementAccessExpression(value)) {
        return existingValue(value.expression)
    }

    return ts.isIdentifier(value) || value.kind === ts.SyntaxKind.ThisKeyword

}

function callRule(call, checker) {

    const target = call.expression
    const name = methodName(target)

    if (!name) {
        return
    }

    const receiver = target.expression

    if (arrayMethods.has(name) || chainMethods.has(name)) {

        const type = checker.getNonNullableType(checker.getTypeAtLocation(receiver))

        if (arrayMethods.has(name) && isArrayType(type, checker)) {
            return 25
        }

        if (chainMethods.has(name) && checker.getPromisedTypeOfPromise(type)) {
            return 26
        }

    }

    const argument = call.arguments[0]

    if (ts.isIdentifier(receiver) && receiver.text === 'Promise' && argument) {

        const input = ts.skipOuterExpressions(argument)

        if (name === 'all' && !existingValue(input)) {
            return 26
        }

        if (name === 'resolve' && !existingValue(input) &&
            (ts.isCallExpression(input) || ts.isNewExpression(input) || ts.isAwaitExpression(input))) {
            return 26
        }

    }

    if (name === '$transaction' || name === 'getOrLoadAndSet' || name === 'getManyOrLoadAndSet') {

        const loader = call.arguments[name === '$transaction' ? 0 : 1]

        if (loader && checker.getTypeAtLocation(loader).getCallSignatures().length) {
            return 26
        }

    }

}

// Examine the returned value, including its object fields, arguments and chains.
// JSX props and children belong to the element. The source walk still checks
// each callback's own returns, including concise arrows inside JSX.
function computation(node, checker) {

    if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) {
        return { node, rule: 26 }
    }

    if (ts.isFunctionLike(node) || ts.isClassLike(node) || ts.isTypeNode(node) || ts.isJsxChild(node)) {
        return
    }

    if (ts.isNewExpression(node) && node.expression.getText() === 'Promise') {
        return { node, rule: 26 }
    }

    if (ts.isCallExpression(node)) {

        const rule = callRule(node, checker)

        if (rule) {
            return { node, rule }
        }

    }

    const nested = ts.forEachChild(node, child => computation(child, checker))
    return nested

}

function checkReturn(expression, checker, report) {

    let result = ts.skipOuterExpressions(expression)

    if (ts.isAwaitExpression(result)) {
        result = ts.skipOuterExpressions(result.expression)
    }

    if (ts.isObjectLiteralExpression(result) && result.properties.length > 1) {

        const mergesOnlySpreads = result.properties.every(ts.isSpreadAssignment)

        if (mergesOnlySpreads) {
            report(result, '#98  Name the merged result in a local const. Make override precedence clear.')
        }

    }

    if (ts.isIdentifier(result)) {

        const binding = checker.getSymbolAtLocation(result)?.valueDeclaration

        if (!binding || !ts.isVariableDeclaration(binding) || !binding.initializer ||
            !ts.isVariableDeclarationList(binding.parent) || binding.parent.flags & ts.NodeFlags.Const ||
            binding.parent.parent.parent !== expression.parent.parent) {
            return
        }

        result = binding.initializer

    }

    const work = computation(result, checker)

    if (!work) {
        return
    }

    if (work.node !== result || ts.isArrowFunction(expression.parent)) {
        report(work.node, '#27  Name the whole result or extract the callback computation into a local const.')
    } else if (work.rule === 25) {
        report(work.node, '#25  Save the array result in a local const before returning it.')
    } else {
        report(work.node, '#26  Save the promise, callback result or function in a local const. Preserve await.')
    }

}

export function checkResults(node, context, report, review) {

    const { checker, presets } = context

    if (ts.isConditionalExpression(node)) {
        checkChoice(node, report)
    } else if (presets.has('obelisk') && ts.isCallExpression(node)) {
        checkLoader(node, report, review)
    } else if (ts.isReturnStatement(node) && node.expression) {
        checkReturn(node.expression, checker, report)
    } else if (ts.isArrowFunction(node) && !ts.isBlock(node.body)) {
        checkReturn(node.body, checker, report)
    }

}
