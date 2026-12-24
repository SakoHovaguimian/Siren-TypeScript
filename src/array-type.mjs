export function isArrayType(type, checker) {

    if (type.isUnion()) {

        const allArrays = type.types.every(member => isArrayType(member, checker))
        return allArrays

    }

    const base = checker.getBaseConstraintOfType(type) ?? type
    return checker.isArrayType(base) || checker.isTupleType(base)

}
