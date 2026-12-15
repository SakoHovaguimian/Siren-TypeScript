import ts from 'typescript'

// Direct object values share a layout. Calls, callbacks and array items
// start their own groups, even when they appear inside a property.
function collectObjects(node, objects) {

    objects.push(node)

    for (const property of node.properties) {

        if (!ts.isPropertyAssignment(property) && !ts.isSpreadAssignment(property)) {
            continue
        }

        const value = ts.skipOuterExpressions(property.initializer ?? property.expression)

        if (ts.isObjectLiteralExpression(value)) {
            collectObjects(value, objects)
        }

    }

}

export function checkObjectLayout(node, context, prismaLayouts, report) {

    let owner = node.parent

    while (ts.isOuterExpression(owner)) {
        owner = owner.parent
    }

    if (ts.isPropertyAssignment(owner) || ts.isSpreadAssignment(owner) || ts.isAssignmentTarget(node)) {
        return
    }

    const source = node.getSourceFile()
    const line = offset => source.getLineAndCharacterOfPosition(offset).line
    const objects = []
    collectObjects(node, objects)

    const expanded = line(node.getStart(source)) !== line(node.end) ||
        objects.some(({ properties }) => properties.length >= 3 && !properties.every(ts.isShorthandPropertyAssignment))

    for (const object of objects) {

        const { properties } = object

        if (!properties.length) {

            const inside = source.text.slice(object.getStart(source) + 1, object.end - 1)

            if (inside && !inside.trim()) {
                report(object, '#96  Keep empty object braces together as {}.')
            }

            continue

        }

        // Rules 35 and 36 own the query options and literal where layout.
        if (!expanded || prismaLayouts.has(object)) {
            continue
        }

        const separate = properties.every((property, index) => {

            const previous = index ? properties[index - 1].end : properties.pos
            return line(property.getStart(source)) > line(previous)

        })

        if (separate && line(properties.at(-1).end) < line(object.end)) {
            continue
        }

        const helper = ts.findAncestor(
            object,
            parent => ts.isCallExpression(parent) && context.helpers.has(context.checker.getResolvedSignature(parent)?.declaration)
        )

        if (helper) {
            report(object, '#96  Extract this object into an expanded local value to keep the helper on one line.')
        } else {
            report(object, '#96  Expand this object. Give each property and the closing brace a separate line.')
        }

    }

}
