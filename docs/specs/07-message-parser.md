# 07 — Message parser

The parser splits a fixed-width text message into labelled fields using an XML **message parser definition** (`.mpd`, or `.xml`). It is used in the message list (Parser tab, MSG-034) and in the **Parser Editor** document (Tools → Parser Editor…).

v1 reference: `Dotc.MQExplorerPlus.Core/Models/Parser/*` and `ParserSchema.xsd`. v2 MUST read every definition v1 accepts and produce the same result tree.

## 1. Definition format

```xml
<parser>
   <parts>
      <part id="address">
         <field label="Street" length="30" />
         <field label="Zip" length="5" />
      </part>
   </parts>
   <message>
      <const label="Record type" value="ORD" />
      <field label="Count" length="2" id="N" />
      <loop label="Lines" from="1" to="{N}">
         <field label="Item" length="10" />
      </loop>
      <field label="Kind" length="1" id="K" />
      <switch label="Details" on="{K}">
         <case label="Person" when="P"> <partRef label="Home" partId="address" /> </case>
         <else label="Other"> <field label="Raw" length="20" /> </else>
      </switch>
   </message>
</parser>
```

- **PRS-001 [P]** Root `<parser>` contains `<parts>` (optional content) and `<message>`.
- **PRS-002 [P]** Elements and attributes:

| Element | Attributes | Allowed in | Meaning |
|---|---|---|---|
| `field` | `label` (req), `length` (req, > 0), `id` (opt) | everywhere | Reads `length` characters. If `id` is set (and not `*`), stores the value under that id |
| `const` | `label` (req), `value` (req) | everywhere | Reads `value.length` characters and checks they equal `value` |
| `group` | `label` (req) | everywhere | Groups children under one node |
| `loop` | `label`, `from`, `to` (req), `step` (opt, default `1`) | message, group, case, else, loop | Repeats its children for `index = from; index*step <= to*step; index += step`. One child group per iteration, labelled with the index |
| `switch` | `label`, `on` (req) | message, group, case, else, loop | Picks the first `case` whose `when` equals the `on` value; otherwise `else`. Exactly one `else` max |
| `case` | `label`, `when` (req) | switch | |
| `else` | `label` | switch | |
| `partRef` | `label`, `partId` (req) | message, group, case, else, loop | Inserts the fields of `<part id=…>` as a group labelled `label` |
| `part` | `id` (req, unique) | parts | Reusable fields; may contain `field`, `group`, `const` only |

- **PRS-003 [P]** Values of `from`, `to`, `step`, `on` and `when` are either literals or **references** `{id}` to a value stored by an earlier `field` with that `id`. Numeric attributes are parsed as invariant integers.
- **PRS-004 [P]** v2 ships the XSD (converted from v1 `ParserSchema.xsd`) for editor validation and completion.

## 2. Parsing semantics

- **PRS-010 [P]** The message text is consumed left to right; each field/const reads exactly its length.
- **PRS-011 [P]** If the message ends before a field is complete: the node is marked in error, gets the rest of the text as value, and parsing stops with "End of message reached! Missing n char(s)!".
- **PRS-012 [P]** A const whose value differs is marked in error and parsing stops ("Invalid constant check").
- **PRS-013 [P]** Loop errors: step 0 → "Invalid Loop: step cannot be 0"; `to < from` with positive step or `to > from` with negative step → "Invalid loop".
- **PRS-014 [P]** Switch without a matching case and without else → "Invalid switch: case not found and else not defined".
- **PRS-015 [P]** Unknown `partId` → "Invalid partRef: unknow part id '<id>'" (fix the typo in v2: "unknown").
- **PRS-016 [P]** After a successful parse, remaining characters are shown as **Unparsed data** and the result is flagged as incomplete.
- **PRS-017 [P]** The result is a tree: label, value, start position, length, error flag. Nodes after the error keep empty values.
- **PRS-018 [C]** v1 parses the decoded **text** (string positions). v2 keeps that, and SHOULD add an option to parse **bytes** (for binary/EBCDIC records) in a later version (Q-13).

## 3. Parser in the message list

- **PRS-020 [P]** "Load…" (Parser group) loads a definition file; its file name is shown. The highlighted message is parsed whenever the selection changes.
- **PRS-021 [P]** The Parser tab shows the result as a tree-table (Label | Value | Position | Length), errors highlighted, plus unparsed data.
- **PRS-022 [N]** Remember the last definition per queue (by queue unique ID) in settings.

## 4. Parser editor

- **PRS-030 [P]** A document with an XML editor (syntax highlight, folding, schema completion and validation) pre-filled with:
  ```xml
  <parser>
  	<parts/>
  	<message>
  		<field label="sample" length="15" />
  	</message>
  </parser>
  ```
- **PRS-031 [P]** A sample message text box and a **Parse** action that shows the result tree (same view as PRS-021). Definition errors are shown in an error panel.
- **PRS-032 [P]** Load… / Save… (`.mpd`, `.xml`, all files). Save validates the definition first. Saved XML is indented with 3 spaces.
- **PRS-033 [N]** Parse automatically after each edit (debounced).
