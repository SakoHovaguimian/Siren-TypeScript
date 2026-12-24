import ts from 'typescript'

import { isArrayType } from './array-type.mjs'
import { projectPath } from './project.mjs'

function constantInitializer(declaration) {

    if (declaration && ts.isVariableDeclaration(declaration) && ts.isIdentifier(declaration.name) &&
        ts.isVariableDeclarationList(declaration.parent) && declaration.parent.flags & ts.NodeFlags.Const) {
        return declaration.initializer
    }

}

function resolveRenderer(name, checker) {

    let symbol = checker.getSymbolAtLocation(name)

    if (symbol?.flags & ts.SymbolFlags.Alias) {
        symbol = checker.getAliasedSymbol(symbol)
    }

    const declaration = symbol?.valueDeclaration

    if (!declaration || declaration.getSourceFile().isDeclarationFile) {
        return
    }

    if (ts.isFunctionDeclaration(declaration)) {
        return declaration
    }

    const initializer = constantInitializer(declaration)
    const value = initializer && ts.skipOuterExpressions(initializer)

    if (value && (ts.isArrowFunction(value) || ts.isFunctionExpression(value))) {
        return value
    }

}

// Inspect possible rendered values, skipping predicates and nested children.
function visitResults(expression, visit) {

    const value = ts.skipOuterExpressions(expression)
    const operator = ts.isBinaryExpression(value) && value.operatorToken.kind

    if (ts.isConditionalExpression(value)) {

        visitResults(value.whenTrue, visit)
        visitResults(value.whenFalse, visit)

    } else if (operator === ts.SyntaxKind.AmpersandAmpersandToken) {
        visitResults(value.right, visit)
    } else if (operator === ts.SyntaxKind.BarBarToken || operator === ts.SyntaxKind.QuestionQuestionToken) {

        visitResults(value.left, visit)
        visitResults(value.right, visit)

    } else {
        visit(value)
    }

}

function visitReturns(body, visit) {

    function walk(node) {

        if (ts.isFunctionLike(node) || ts.isClassLike(node)) {
            return
        }

        if (ts.isReturnStatement(node) && node.expression) {
            visitResults(node.expression, visit)
        } else {
            ts.forEachChild(node, walk)
        }

    }

    if (ts.isBlock(body)) {
        walk(body)
    } else {
        visitResults(body, visit)
    }

}

function missingKey(node) {

    if (ts.isJsxFragment(node)) {
        return 'a shorthand fragment'
    }

    const tag = ts.isJsxElement(node) ? node.openingElement : node

    if (!ts.isJsxOpeningLikeElement(tag)) {
        return
    }

    for (const prop of tag.attributes.properties) {

        // An unknown spread can supply the key.
        if (ts.isJsxSpreadAttribute(prop) || prop.name.text === 'key') {
            return
        }

    }

    return `<${tag.tagName.getText()}>`

}

function isRenderFunction(node) {

    if (ts.isExportAssignment(node.parent) || ts.getModifiers(node)?.some(item => item.kind === ts.SyntaxKind.DefaultKeyword)) {
        return true
    }

    const owner = ts.isVariableDeclaration(node.parent) ? node.parent : node
    return /^(?:[A-Z]|render(?:[A-Z]|$))/.test(owner.name?.text ?? '')

}

export function checkReactLists(source, root, checker, review) {

    const checked = new Set()

    function checkMap(node) {

        if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression) ||
            node.expression.name.text !== 'map' || checked.has(node)) {
            return
        }

        const callback = node.arguments[0]

        if (!callback || (!ts.isIdentifier(callback) && !ts.isPropertyAccessExpression(callback))) {
            return
        }

        const type = checker.getNonNullableType(checker.getTypeAtLocation(node.expression.expression))

        if (!isArrayType(type, checker)) {
            return
        }

        const renderer = resolveRenderer(callback, checker)

        if (!renderer?.body) {
            return
        }

        visitReturns(renderer.body, result => {

            if (!ts.isJsxChild(result)) {
                return
            }

            checked.add(node)
            const tag = missingKey(result)

            if (!tag) {
                return
            }

            const file = result.getSourceFile()
            const line = file.getLineAndCharacterOfPosition(result.getStart(file)).line + 1
            const location = projectPath(root, file.fileName) + ':' + line
            const advice = ts.isJsxFragment(result) ? 'Use a keyed Fragment.' : 'Give the outer element a stable key from the item.'
            review(callback, `#104  ${callback.getText()} returns ${tag} without a key at ${location}. ${advice}`)

        })

    }

    function checkList(value) {

        const initializer = ts.isIdentifier(value) && constantInitializer(checker.getSymbolAtLocation(value)?.valueDeclaration)

        if (initializer && initializer.getSourceFile() === source) {
            visitResults(initializer, checkMap)
        } else {
            checkMap(value)
        }

    }

    function visit(node) {

        if (ts.isJsxExpression(node) && node.expression &&
            (!ts.isJsxAttribute(node.parent) || node.parent.name.text === 'children')) {
            visitResults(node.expression, checkList)
        } else if (ts.isFunctionLike(node) && node.body && isRenderFunction(node)) {
            visitReturns(node.body, checkList)
        }

        ts.forEachChild(node, visit)

    }

    visit(source)
    return checked.size

}
