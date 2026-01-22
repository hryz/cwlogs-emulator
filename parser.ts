// CloudWatch Logs Insights Query Parser
// Translates CW Insights syntax to SQLite SQL

// ============================================================================
// Token Types
// ============================================================================

type TokenType =
    | 'PIPE'
    | 'COMMA'
    | 'LPAREN'
    | 'RPAREN'
    | 'LBRACKET'
    | 'RBRACKET'
    | 'KEYWORD'
    | 'OPERATOR'
    | 'FIELD'
    | 'STRING'
    | 'NUMBER'
    | 'REGEX'
    | 'IDENTIFIER'

interface Token {
    type: TokenType
    value: string
    position: number
}

// ============================================================================
// AST Node Types
// ============================================================================

interface FieldsCommand {
    type: 'fields'
    fields: AliasedField[]
}

interface FilterCommand {
    type: 'filter'
    expression: Expression
}

interface SortCommand {
    type: 'sort'
    field: string
    direction: 'asc' | 'desc'
}

interface LimitCommand {
    type: 'limit'
    count: number
}

type Command = FieldsCommand | FilterCommand | SortCommand | LimitCommand

type Expression =
    | BinaryExpression
    | UnaryExpression
    | FieldRef
    | StringLiteral
    | NumberLiteral
    | RegexLiteral
    | ArrayLiteral
    | FunctionCall

interface BinaryExpression {
    type: 'binary'
    operator: string
    left: Expression
    right: Expression
}

interface UnaryExpression {
    type: 'unary'
    operator: string
    operand: Expression
}

interface FieldRef {
    type: 'field'
    name: string
}

interface StringLiteral {
    type: 'string'
    value: string
}

interface NumberLiteral {
    type: 'number'
    value: number
}

interface RegexLiteral {
    type: 'regex'
    pattern: string
}

interface ArrayLiteral {
    type: 'array'
    values: Expression[]
}

interface FunctionCall {
    type: 'function'
    name: string
    args: Expression[]
}

interface AliasedField {
    expression: Expression
    alias: string | null
}

// ============================================================================
// Tokenizer
// ============================================================================

const KEYWORDS = new Set(['fields', 'filter', 'sort', 'limit', 'asc', 'desc', 'and', 'or', 'not', 'like', 'in', 'as'])

function tokenize(query: string): Token[] {
    const tokens: Token[] = []
    let pos = 0

    const char = (): string => query[pos]!
    const charAt = (offset: number): string | undefined => query[pos + offset]

    while (pos < query.length) {
        const c = char()

        // Skip whitespace
        if (/\s/.test(c)) {
            pos++
            continue
        }

        // Pipe
        if (c === '|') {
            tokens.push({ type: 'PIPE', value: '|', position: pos })
            pos++
            continue
        }

        // Comma
        if (c === ',') {
            tokens.push({ type: 'COMMA', value: ',', position: pos })
            pos++
            continue
        }

        // Parentheses
        if (c === '(') {
            tokens.push({ type: 'LPAREN', value: '(', position: pos })
            pos++
            continue
        }
        if (c === ')') {
            tokens.push({ type: 'RPAREN', value: ')', position: pos })
            pos++
            continue
        }

        // Brackets
        if (c === '[') {
            tokens.push({ type: 'LBRACKET', value: '[', position: pos })
            pos++
            continue
        }
        if (c === ']') {
            tokens.push({ type: 'RBRACKET', value: ']', position: pos })
            pos++
            continue
        }

        // Multi-char operators
        if (query.slice(pos, pos + 2) === '!=') {
            tokens.push({ type: 'OPERATOR', value: '!=', position: pos })
            pos += 2
            continue
        }
        if (query.slice(pos, pos + 2) === '<=') {
            tokens.push({ type: 'OPERATOR', value: '<=', position: pos })
            pos += 2
            continue
        }
        if (query.slice(pos, pos + 2) === '>=') {
            tokens.push({ type: 'OPERATOR', value: '>=', position: pos })
            pos += 2
            continue
        }
        if (query.slice(pos, pos + 2) === '=~') {
            tokens.push({ type: 'OPERATOR', value: '=~', position: pos })
            pos += 2
            continue
        }

        // Single-char operators
        if ('=<>'.includes(c)) {
            tokens.push({ type: 'OPERATOR', value: c, position: pos })
            pos++
            continue
        }

        // Regex literal /pattern/
        if (c === '/') {
            const start = pos
            pos++ // skip opening /
            let pattern = ''
            while (pos < query.length && char() !== '/') {
                if (char() === '\\' && pos + 1 < query.length) {
                    pattern += char() + charAt(1)
                    pos += 2
                } else {
                    pattern += char()
                    pos++
                }
            }
            pos++ // skip closing /
            tokens.push({ type: 'REGEX', value: pattern, position: start })
            continue
        }

        // String literal "..." or '...'
        if (c === '"' || c === "'") {
            const quote = c
            const start = pos
            pos++ // skip opening quote
            let str = ''
            while (pos < query.length && char() !== quote) {
                if (char() === '\\' && pos + 1 < query.length) {
                    str += charAt(1)
                    pos += 2
                } else {
                    str += char()
                    pos++
                }
            }
            pos++ // skip closing quote
            tokens.push({ type: 'STRING', value: str, position: start })
            continue
        }

        // Number
        if (/[0-9]/.test(c) || (c === '-' && /[0-9]/.test(charAt(1) ?? ''))) {
            const start = pos
            if (c === '-') pos++
            while (pos < query.length && /[0-9.]/.test(char())) {
                pos++
            }
            tokens.push({ type: 'NUMBER', value: query.slice(start, pos), position: start })
            continue
        }

        // Field reference @field or identifier
        if (c === '@' || /[a-zA-Z_]/.test(c)) {
            const start = pos
            while (pos < query.length && /[a-zA-Z0-9_@.]/.test(char())) {
                pos++
            }
            const value = query.slice(start, pos)
            const lower = value.toLowerCase()

            if (value.startsWith('@')) {
                tokens.push({ type: 'FIELD', value: value, position: start })
            } else if (KEYWORDS.has(lower)) {
                tokens.push({ type: 'KEYWORD', value: lower, position: start })
            } else {
                tokens.push({ type: 'IDENTIFIER', value: value, position: start })
            }
            continue
        }

        throw new Error(`Unexpected character '${c}' at position ${pos}`)
    }

    return tokens
}

// ============================================================================
// Parser
// ============================================================================

class Parser {
    private tokens: Token[]
    private pos = 0

    constructor(tokens: Token[]) {
        this.tokens = tokens
    }

    parse(): Command[] {
        const commands: Command[] = []

        while (this.pos < this.tokens.length) {
            // Skip leading pipes
            if (this.peek()?.type === 'PIPE') {
                this.consume('PIPE')
                continue
            }

            const command = this.parseCommand()
            if (command) {
                commands.push(command)
            }
        }

        return commands
    }

    private peek(): Token | undefined {
        return this.tokens[this.pos]
    }

    private consume(type?: TokenType): Token {
        const token = this.tokens[this.pos]
        if (!token) {
            throw new Error('Unexpected end of input')
        }
        if (type && token.type !== type) {
            throw new Error(`Expected ${type} but got ${token.type} at position ${token.position}`)
        }
        this.pos++
        return token
    }

    private parseCommand(): Command | null {
        const token = this.peek()
        if (!token || token.type !== 'KEYWORD') {
            return null
        }

        switch (token.value) {
            case 'fields':
                return this.parseFields()
            case 'filter':
                return this.parseFilter()
            case 'sort':
                return this.parseSort()
            case 'limit':
                return this.parseLimit()
            default:
                // Skip unknown commands
                this.consume()
                return null
        }
    }

    private parseFields(): FieldsCommand {
        this.consume('KEYWORD') // 'fields'
        const fields: AliasedField[] = []

        while (this.peek() && this.peek()!.type !== 'PIPE') {
            const token = this.peek()

            if (token?.type === 'COMMA') {
                this.consume('COMMA')
                continue
            }

            if (token?.type === 'FIELD' || token?.type === 'IDENTIFIER') {
                let expression: Expression
                const name = this.consume().value

                // Check if this is a function call
                if (this.peek()?.type === 'LPAREN') {
                    this.consume('LPAREN')
                    const args: Expression[] = []

                    // Parse arguments
                    while (this.peek() && this.peek()!.type !== 'RPAREN') {
                        const argToken = this.peek()
                        if (argToken?.type === 'FIELD' || argToken?.type === 'IDENTIFIER') {
                            args.push({ type: 'field', name: this.consume().value })
                        } else if (argToken?.type === 'COMMA') {
                            this.consume('COMMA')
                        } else {
                            break
                        }
                    }

                    this.consume('RPAREN')
                    expression = { type: 'function', name, args }
                } else {
                    expression = { type: 'field', name }
                }

                // Check for alias
                let alias: string | null = null
                if (this.peek()?.type === 'KEYWORD' && this.peek()!.value === 'as') {
                    this.consume('KEYWORD') // 'as'
                    const aliasToken = this.peek()
                    if (aliasToken?.type === 'IDENTIFIER' || aliasToken?.type === 'FIELD') {
                        alias = this.consume().value
                    }
                }

                fields.push({ expression, alias })
            } else {
                break
            }
        }

        return { type: 'fields', fields }
    }

    private parseFilter(): FilterCommand {
        this.consume('KEYWORD') // 'filter'
        const expression = this.parseExpression()
        return { type: 'filter', expression }
    }

    private parseSort(): SortCommand {
        this.consume('KEYWORD') // 'sort'
        const fieldToken = this.peek()
        if (!fieldToken || (fieldToken.type !== 'FIELD' && fieldToken.type !== 'IDENTIFIER')) {
            throw new Error('Expected field name after sort')
        }
        const field = this.consume().value

        let direction: 'asc' | 'desc' = 'asc'
        if (this.peek()?.type === 'KEYWORD') {
            const dirToken = this.peek()!
            if (dirToken.value === 'asc' || dirToken.value === 'desc') {
                direction = this.consume('KEYWORD').value as 'asc' | 'desc'
            }
        }

        return { type: 'sort', field, direction }
    }

    private parseLimit(): LimitCommand {
        this.consume('KEYWORD') // 'limit'
        const numToken = this.consume('NUMBER')
        return { type: 'limit', count: parseInt(numToken.value, 10) }
    }

    private parseExpression(): Expression {
        return this.parseOr()
    }

    private parseOr(): Expression {
        let left = this.parseAnd()

        while (this.peek()?.type === 'KEYWORD' && this.peek()!.value === 'or') {
            this.consume('KEYWORD')
            const right = this.parseAnd()
            left = { type: 'binary', operator: 'or', left, right }
        }

        return left
    }

    private parseAnd(): Expression {
        let left = this.parseNot()

        while (this.peek()?.type === 'KEYWORD' && this.peek()!.value === 'and') {
            this.consume('KEYWORD')
            const right = this.parseNot()
            left = { type: 'binary', operator: 'and', left, right }
        }

        return left
    }

    private parseNot(): Expression {
        if (this.peek()?.type === 'KEYWORD' && this.peek()!.value === 'not') {
            this.consume('KEYWORD')
            const operand = this.parseNot()
            return { type: 'unary', operator: 'not', operand }
        }
        return this.parseComparison()
    }

    private parseComparison(): Expression {
        let left = this.parsePrimary()

        const token = this.peek()

        // Handle 'not like' as a two-token operator
        if (token?.type === 'KEYWORD' && token.value === 'not') {
            const nextPos = this.pos + 1
            if (this.tokens[nextPos]?.type === 'KEYWORD' && this.tokens[nextPos]?.value === 'like') {
                this.consume('KEYWORD') // 'not'
                this.consume('KEYWORD') // 'like'
                const right = this.parsePrimary()
                return { type: 'binary', operator: 'not like', left, right }
            }
        }

        // Handle 'like' and 'in' keywords
        if (token?.type === 'KEYWORD' && (token.value === 'like' || token.value === 'in')) {
            const op = this.consume('KEYWORD').value
            const right = op === 'in' ? this.parseArray() : this.parsePrimary()
            return { type: 'binary', operator: op, left, right }
        }

        // Handle regular operators
        if (token?.type === 'OPERATOR') {
            const op = this.consume('OPERATOR').value
            const right = this.parsePrimary()
            return { type: 'binary', operator: op, left, right }
        }

        return left
    }

    private parseArray(): ArrayLiteral {
        this.consume('LBRACKET')
        const values: Expression[] = []

        while (this.peek() && this.peek()!.type !== 'RBRACKET') {
            values.push(this.parsePrimary())
            if (this.peek()?.type === 'COMMA') {
                this.consume('COMMA')
            }
        }

        this.consume('RBRACKET')
        return { type: 'array', values }
    }

    private parsePrimary(): Expression {
        const token = this.peek()

        if (!token) {
            throw new Error('Unexpected end of input')
        }

        // Parenthesized expression
        if (token.type === 'LPAREN') {
            this.consume('LPAREN')
            const expr = this.parseExpression()
            this.consume('RPAREN')
            return expr
        }

        // Field reference
        if (token.type === 'FIELD' || token.type === 'IDENTIFIER') {
            return { type: 'field', name: this.consume().value }
        }

        // String literal
        if (token.type === 'STRING') {
            return { type: 'string', value: this.consume().value }
        }

        // Number literal
        if (token.type === 'NUMBER') {
            return { type: 'number', value: parseFloat(this.consume().value) }
        }

        // Regex literal
        if (token.type === 'REGEX') {
            return { type: 'regex', pattern: this.consume().value }
        }

        throw new Error(`Unexpected token ${token.type} at position ${token.position}`)
    }
}

// ============================================================================
// SQL Generator
// ============================================================================

interface QueryContext {
    logGroup: string
    startTime: number
    endTime: number
}

// Known built-in CloudWatch Logs fields
const KNOWN_FIELDS = new Set(['@message', '@timestamp', '@log', '@logStream', '@ptr'])

export class InvalidFieldError extends Error {
    constructor(public field: string) {
        super(`Unknown field: ${field}`)
        this.name = 'InvalidFieldError'
    }
}

function mapField(field: string, validate = false): string {
    // Map CW fields to SQLite columns
    switch (field) {
        case '@message':
            return 'message'
        case '@timestamp':
            return 'timestamp'
        case '@log':
            return 'log_group'
        case '@logStream':
            return 'log_stream'
        case '@ptr':
            return 'id'
        default:
            // For custom fields starting with @, validate if enabled
            if (field.startsWith('@')) {
                if (validate && !KNOWN_FIELDS.has(field)) {
                    throw new InvalidFieldError(field)
                }
                return field.slice(1)
            }
            // Custom field - extract from JSON if message is JSON
            // Use CASE to avoid json_extract error on non-JSON messages
            return `CASE WHEN json_valid(message) THEN json_extract(message, '$.${field}') END`
    }
}

function containsJsonField(expr: Expression): boolean {
    switch (expr.type) {
        case 'field':
            return !expr.name.startsWith('@')
        case 'binary':
            return containsJsonField(expr.left) || containsJsonField(expr.right)
        case 'unary':
            return containsJsonField(expr.operand)
        default:
            return false
    }
}

function getJsonFields(expr: Expression): string[] {
    const fields: string[] = []
    function collect(e: Expression) {
        switch (e.type) {
            case 'field':
                if (!e.name.startsWith('@')) fields.push(e.name)
                break
            case 'binary':
                collect(e.left)
                collect(e.right)
                break
            case 'unary':
                collect(e.operand)
                break
        }
    }
    collect(expr)
    return fields
}

function expressionToSQL(expr: Expression): string {
    switch (expr.type) {
        case 'field':
            return mapField(expr.name)

        case 'string':
            return `'${expr.value.replace(/'/g, "''")}'`

        case 'number':
            return expr.value.toString()

        case 'regex':
            // SQLite doesn't have native regex, use LIKE as approximation
            // Convert simple regex patterns to LIKE
            let pattern = expr.pattern
            // Handle case-insensitive flag
            const caseInsensitive = pattern.startsWith('(?i)')
            if (caseInsensitive) {
                pattern = pattern.slice(4)
            }
            // Convert .* to %
            pattern = pattern.replace(/\.\*/g, '%')
            // Convert . to _
            pattern = pattern.replace(/(?<!\\)\./g, '_')
            // Escape existing % and _
            pattern = pattern.replace(/%/g, '%%').replace(/_/g, '__')
            // Revert our conversions (rough approximation)
            pattern = pattern.replace(/%%/g, '%').replace(/__/g, '_')
            return `'%${pattern}%'`

        case 'array':
            const values = expr.values.map(v => expressionToSQL(v)).join(', ')
            return `(${values})`

        case 'binary':
            const left = expressionToSQL(expr.left)
            const right = expressionToSQL(expr.right)

            switch (expr.operator) {
                case 'and':
                    return `(${left} AND ${right})`
                case 'or':
                    return `(${left} OR ${right})`
                case 'like':
                    // CW 'like' is substring match, SQLite LIKE needs %
                    if (expr.right.type === 'string') {
                        return `${left} LIKE '%${expr.right.value.replace(/'/g, "''")}%'`
                    }
                    if (expr.right.type === 'regex') {
                        return `${left} LIKE ${right}`
                    }
                    return `${left} LIKE ${right}`
                case 'not like':
                    if (expr.right.type === 'string') {
                        return `${left} NOT LIKE '%${expr.right.value.replace(/'/g, "''")}%'`
                    }
                    return `${left} NOT LIKE ${right}`
                case 'in':
                    return `${left} IN ${right}`
                case '=~':
                    // Regex match - use LIKE as approximation
                    return `${left} LIKE ${right}`
                case '=':
                case '!=':
                case '<':
                case '>':
                case '<=':
                case '>=': {
                    const baseExpr = `${left} ${expr.operator} ${right}`
                    // Add NULL checks for JSON fields (also validates JSON)
                    const jsonFields = getJsonFields(expr)
                    if (jsonFields.length > 0) {
                        const nullChecks = jsonFields
                            .map(f => `CASE WHEN json_valid(message) THEN json_extract(message, '$.${f}') END IS NOT NULL`)
                            .join(' AND ')
                        return `(${baseExpr} AND ${nullChecks})`
                    }
                    return baseExpr
                }
                default:
                    throw new Error(`Unknown operator: ${expr.operator}`)
            }

        case 'unary':
            const operand = expressionToSQL(expr.operand)
            if (expr.operator === 'not') {
                return `NOT (${operand})`
            }
            throw new Error(`Unknown unary operator: ${expr.operator}`)
        default:
            throw new Error(`Unknown expression type: ${expr.type}`)
    }
}

export interface ParsedQuery {
    selectFields: AliasedField[]
    whereClause: string
    orderBy: string | null
    orderDirection: 'ASC' | 'DESC'
    limit: number | null
}

export function parseQuery(queryString: string): ParsedQuery {
    const tokens = tokenize(queryString)
    const parser = new Parser(tokens)
    const commands = parser.parse()

    // Default fields with new structure
    let selectFields: AliasedField[] = [
        { expression: { type: 'field', name: '@message' }, alias: null },
        { expression: { type: 'field', name: '@timestamp' }, alias: null }
    ]
    let whereConditions: string[] = []
    let orderBy: string | null = null
    let orderDirection: 'ASC' | 'DESC' = 'ASC'
    let limit: number | null = null

    for (const cmd of commands) {
        switch (cmd.type) {
            case 'fields':
                selectFields = cmd.fields
                break
            case 'filter':
                whereConditions.push(expressionToSQL(cmd.expression))
                break
            case 'sort':
                orderBy = mapField(cmd.field)
                orderDirection = cmd.direction.toUpperCase() as 'ASC' | 'DESC'
                break
            case 'limit':
                limit = cmd.count
                break
        }
    }

    return {
        selectFields,
        whereClause: whereConditions.length > 0 ? whereConditions.join(' AND ') : '',
        orderBy,
        orderDirection,
        limit,
    }
}

function expressionToSelectSQL(expr: Expression): string {
    if (expr.type === 'field') {
        return mapField(expr.name)
    }
    if (expr.type === 'function') {
        if (expr.name === 'ltrim') {
            const arg = expr.args[0]
            if (arg?.type === 'field') {
                return `ltrim(${mapField(arg.name)})`
            }
        }
        throw new Error(`Unknown function: ${expr.name}`)
    }
    throw new Error(`Cannot use ${expr.type} in SELECT`)
}

export function toSQL(queryString: string, ctx: QueryContext): string {
    const parsed = parseQuery(queryString)

    // Build SELECT clause - track function expression index for default aliases
    let funcExprIndex = 0
    const selectCols = parsed.selectFields.map(f => {
        const col = expressionToSelectSQL(f.expression)
        let alias: string
        if (f.alias) {
            alias = f.alias
        } else if (f.expression.type === 'function') {
            alias = `expr${++funcExprIndex}`
        } else if (f.expression.type === 'field') {
            alias = f.expression.name
        } else {
            alias = `expr${++funcExprIndex}`
        }
        return `${col} AS "${alias}"`
    }).join(', ')

    // Build WHERE clause
    let where = `log_group = '${ctx.logGroup}' AND timestamp BETWEEN ${ctx.startTime} AND ${ctx.endTime}`
    if (parsed.whereClause) {
        where += ` AND (${parsed.whereClause})`
    }

    // Build ORDER BY clause
    let orderBy = parsed.orderBy
        ? `ORDER BY ${parsed.orderBy} ${parsed.orderDirection}`
        : 'ORDER BY timestamp ASC'

    // Build LIMIT clause
    let limitClause = parsed.limit ? `LIMIT ${parsed.limit}` : ''

    return `SELECT ${selectCols} FROM logs WHERE ${where} ${orderBy} ${limitClause}`.trim()
}

export function executeQuery(
    queryString: string,
    ctx: QueryContext,
    db: { query: (sql: string) => { all: (...args: any[]) => any[] } }
): { field: string; value: string }[][] {
    const parsed = parseQuery(queryString)
    const sql = toSQL(queryString, ctx)

    const rows = db.query(sql).all() as Record<string, any>[]

    // Build alias list matching SELECT order
    let funcExprIndex = 0
    const aliases = parsed.selectFields.map(f => {
        if (f.alias) return f.alias
        if (f.expression.type === 'function') return `expr${++funcExprIndex}`
        if (f.expression.type === 'field') return f.expression.name
        return `expr${++funcExprIndex}`
    })

    return rows.map(row => {
        const result: { field: string; value: string }[] = []

        for (const alias of aliases) {
            const value = row[alias]
            if (value !== undefined && value !== null) {
                result.push({ field: alias, value: String(value) })
            }
        }

        // Always include @ptr
        result.push({ field: '@ptr', value: Bun.randomUUIDv7() })

        return result
    })
}
