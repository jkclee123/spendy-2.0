/** Decimal arithmetic with standard precedence; no JavaScript execution. */
export function evaluateFormula(input: string): number | null {
  if (input.length > 256) return null;
  const source = input.replace(/\s/g, "").replace(/×/g, "*").replace(/÷/g, "/");
  const tokens = source.match(/(?:\d+(?:\.\d*)?|\.\d+)|[+\-*/]/g);
  if (!tokens || tokens.join("") !== source) return null;

  let position = 0;
  function readNumber(): number {
    const sign = tokens![position];
    if (sign === "+" || sign === "-") position++;
    const value = tokens![position++];
    if (value === undefined || !/^\d|^\./.test(value)) return NaN;
    return Number(value) * (sign === "-" ? -1 : 1);
  }
  function readProduct(): number {
    let value = readNumber();
    while (tokens![position] === "*" || tokens![position] === "/") {
      const multiply = tokens![position++] === "*";
      const next = readNumber();
      value = multiply ? value * next : value / next;
    }
    return value;
  }

  let value = readProduct();
  while (tokens[position] === "+" || tokens[position] === "-") {
    const add = tokens[position++] === "+";
    const next = readProduct();
    value = add ? value + next : value - next;
  }
  const rounded = Math.round(value * 100) / 100;
  return position === tokens.length && Number.isFinite(rounded) ? rounded : null;
}
