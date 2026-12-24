import ts from 'typescript'

import { projectPath } from './project.mjs'

function directive(source) {

    for (const statement of source.statements) {

        if (!ts.isPrologueDirective(statement)) {
            break
        }

        const value = statement.expression.text

        if (value === 'use client' || value === 'use server') {
            return value
        }

    }

}

function hasRuntimeBinding(bindings, checker) {

    for (const binding of bindings) {

        if (binding.isTypeOnly) {
            continue
        }

        const symbol = checker.getSymbolAtLocation(binding.name)
        const target = symbol?.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol

        if (target?.flags & ts.SymbolFlags.Value) {
            return true
        }

    }

    return false

}

function runtimeModule(node, checker) {

    if (ts.isImportDeclaration(node)) {

        const clause = node.importClause
        const bindings = clause?.namedBindings

        if (clause?.isTypeOnly) {
            return
        }

        // Bare imports, defaults and namespace imports can load a module without named bindings.
        if (bindings && ts.isNamedImports(bindings) && !clause.name && bindings.elements.length &&
            !hasRuntimeBinding(bindings.elements, checker)) {
            return
        }

        return node.moduleSpecifier

    }

    if (ts.isExportDeclaration(node) && node.moduleSpecifier && !node.isTypeOnly) {

        const bindings = node.exportClause

        if (bindings && ts.isNamedExports(bindings) && !hasRuntimeBinding(bindings.elements, checker)) {
            return
        }

        return node.moduleSpecifier

    }

    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
        return node.arguments[0]
    }

}

function dependencies(source, checker) {

    const imports = []
    let marker

    function visit(node) {

        const specifier = runtimeModule(node, checker)

        if (specifier && ts.isStringLiteralLike(specifier)) {

            if (specifier.text === 'server-only') {

                marker = specifier
                return

            }

            const target = checker.getSymbolAtLocation(specifier)?.valueDeclaration

            if (target && ts.isSourceFile(target) && !target.isDeclarationFile) {
                imports.push({ specifier, target })
            }

        }

        ts.forEachChild(node, visit)

    }

    visit(source)
    return { imports, marker }

}

// Walk back from every marker once. Each recorded step follows a shortest
// runtime path to a server-only module, even when barrels import one another.
function serverPaths(importers, markers) {

    const paths = new Map()
    const queue = [...markers.keys()]

    for (let index = 0; index < queue.length; index++) {

        const target = queue[index]

        for (const source of importers.get(target) ?? []) {

            if (markers.has(source) || paths.has(source)) {
                continue
            }

            paths.set(source, target)
            queue.push(source)

        }

    }

    return paths

}

function describePath(root, source, target, paths, markers) {

    const route = [projectPath(root, source.fileName)]
    let current = target

    while (paths.has(current)) {

        route.push(projectPath(root, current.fileName))
        current = paths.get(current)

    }

    const marker = markers.get(current)
    const line = current.getLineAndCharacterOfPosition(marker.getStart(current)).line + 1
    route.push(projectPath(root, current.fileName) + ':' + line)

    return route.join(' → ')

}

export function checkClientImports(modules, root, checker) {

    const clients = []
    const markers = new Map()
    const importers = new Map()

    for (const { source, review } of modules) {

        const boundary = directive(source)

        // Client code can reference an action without importing its implementation.
        if (boundary === 'use server') {
            continue
        }

        const { imports, marker } = dependencies(source, checker)

        if (marker) {
            markers.set(source, marker)
        }

        if (boundary === 'use client') {

            // Report at the closest client entry instead of repeating the same path upstream.
            clients.push({ source, imports, review })
            continue

        }

        for (const { target } of imports) {

            if (!importers.has(target)) {
                importers.set(target, [])
            }

            importers.get(target).push(source)

        }

    }

    const paths = serverPaths(importers, markers)

    for (const { source, imports, review } of clients) {

        if (markers.has(source)) {
            review(markers.get(source), "#105  This 'use client' entry imports 'server-only'. Keep server work outside the client module.")
        }

        for (const { specifier, target } of imports) {

            if (!markers.has(target) && !paths.has(target)) {
                continue
            }

            const path = describePath(root, source, target, paths, markers)
            review(specifier, `#105  Client import reaches 'server-only' via ${path}. Keep server work outside the client module.`)

        }

    }

    return { clientEntries: clients.length, serverOnlyModules: markers.size }

}
