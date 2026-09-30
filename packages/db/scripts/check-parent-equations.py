"""Schema closure check; no database or inferred ownership is involved."""
from parent_equations import EQUATIONS
from parent_paths import equality

errors, count = [], 0
for model, spec in EQUATIONS.items():
 for equation in spec.split(';'):
  try:
   equality(model, equation)
   count += 1
  except (KeyError, AssertionError) as error:
   errors.append(str(error))
if errors:
 print('\n'.join(errors))
 raise SystemExit(1)
print(f'{len(EQUATIONS)} structural families / {count} explicit equality paths match the current schema.')
