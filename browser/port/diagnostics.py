"""Group TeaVM diagnostics by missing symbol rather than repeating call stacks."""
from pathlib import Path
import re
log = Path('compile.log').read_text(errors='replace')
errors = sorted(set(re.findall(r'Text: (.+)',log)))
if not errors:
    errors = [line for line in log.splitlines() if re.search('error:|exception|could not|failed|at org.teavm.parsing|Caused by',line,re.I)]
for i in range(0,min(180,len(errors)),20):
    print('::error::'+ ' | '.join(errors[i:i+20])[:3800].replace('%','%25'))
for block in log.split('ERROR['):
    if 'Text: ' in block and ('getChannel' in block or 'getUnsafeBufferAddress' in block or 'getUsableSpace' in block):
        print('::notice::'+ ' '.join(block.split())[:650])
