/* CSP-compatible forwarding helpers for the pinned OpenCV Emscripten build.
   Their source replaces the generated versions inside OpenCV's own closure,
   where the free binding/runtime symbols below are defined. No math changes. */
export function craftInvokerFunction(humanName, argTypes, classType, cppInvokerFunc, cppTargetFunc) {
  if (argTypes.length < 2) throwBindingError("argTypes array size mismatch! Must at least get return value and 'this' types!");
  const isMethod = argTypes[1] !== null && classType !== null;
  const needsStack = argTypes.slice(1).some(type => type !== null && type.destructorFunction === undefined);
  const invoke = function () {
    if (arguments.length !== argTypes.length - 2) throwBindingError(`function ${humanName} called with ${arguments.length} arguments, expected ${argTypes.length - 2} args!`);
    const destructors = needsStack ? [] : null;
    const wired = [cppTargetFunc], converted = [];
    if (isMethod) { converted[1] = argTypes[1].toWireType(destructors, this); wired.push(converted[1]); }
    for (let i = 2; i < argTypes.length; i++) { converted[i] = argTypes[i].toWireType(destructors, arguments[i - 2]); wired.push(converted[i]); }
    const result = cppInvokerFunc.apply(null, wired);
    if (needsStack) runDestructors(destructors);
    else for (let i = isMethod ? 1 : 2; i < argTypes.length; i++) {
      if (argTypes[i].destructorFunction !== null) argTypes[i].destructorFunction.call(null, converted[i]);
    }
    if (argTypes[0].name !== 'void') return argTypes[0].fromWireType(result);
  };
  Object.defineProperty(invoke, 'name', { value: makeLegalFunctionName(humanName), configurable: true });
  Object.defineProperty(invoke, 'length', { value: argTypes.length - 2, configurable: true });
  return invoke;
}
export function __emval_get_method_caller(argCount, argTypes) {
  const types = __emval_lookupTypes(argCount, argTypes), retType = types[0];
  const invoke = function (handle, name, destructors, args) {
    const values = []; let offset = 0;
    for (let i = 1; i < types.length; i++) { values.push(types[i].readValueFromPointer(args + offset)); offset += types[i].argPackAdvance; }
    const result = handle[name].apply(handle, values);
    for (let i = 1; i < types.length; i++) if (types[i].deleteObject) types[i].deleteObject(values[i - 1]);
    if (!retType.isVoid) return retType.toWireType(destructors, result);
  };
  Object.defineProperty(invoke, 'name', { value: makeLegalFunctionName('methodCaller_' + retType.name + '_$' + types.slice(1).map(type => type.name).join('_') + '$'), configurable: true });
  return __emval_addMethodCaller(invoke);
}
