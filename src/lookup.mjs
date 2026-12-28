import { createIndexHelpers } from './checker.mjs';
import {
  MEMBER_FLAGS,
  MEMBER_KIND,
  MEMBER_KIND_NAMES,
  SECURITY_NAMES,
  THREAD_SAFETY_NAMES,
} from './dump.mjs';
import { suggestClosest } from './levenshtein.mjs';

function formatFlagNames(flags) {
  const out = [];
  if (flags & MEMBER_FLAGS.DEPRECATED) out.push('Deprecated');
  if (flags & MEMBER_FLAGS.NOT_SCRIPTABLE) out.push('NotScriptable');
  if (flags & MEMBER_FLAGS.READ_ONLY) out.push('ReadOnly');
  return out;
}

function formatMemberSignature(name, tuple) {
  const [kind, , , , , typeName, paramsSig] = tuple;
  if (kind === MEMBER_KIND.Property) {
    return `${name}: ${typeName || 'any'}`;
  }
  if (kind === MEMBER_KIND.Event) {
    return `${name}(${paramsSig || ''})`;
  }
  return `${name}(${paramsSig || ''})${typeName ? ` -> ${typeName}` : ''}`;
}

function getSuperclassChain(className, classes) {
  const chain = [];
  let curr = className;
  const seen = new Set();
  while (curr && classes[curr] && !seen.has(curr)) {
    seen.add(curr);
    chain.push(curr);
    curr = classes[curr].s;
  }
  return chain;
}

function lookupEnum(parts, helpers) {
  const enumName = parts[1];
  const itemName = parts[2];

  if (!enumName) {
    return {
      ok: false,
      text: 'Specify an enum name, e.g. rbx-api-guard lookup Enum.KeyCode',
      data: { error: 'missing-enum-name' },
    };
  }

  const items = helpers.enums[enumName];
  if (!items) {
    const hint = suggestClosest(enumName, helpers.allEnumNames);
    const suffix = hint ? ` Did you mean Enum.${hint}?` : '';
    return {
      ok: false,
      text: `Enum.${enumName} does not exist.${suffix}`,
      data: { error: 'unknown-enum', query: `Enum.${enumName}`, suggestion: hint ? `Enum.${hint}` : null },
    };
  }

  if (itemName) {
    const exists = items.includes(itemName);
    if (!exists) {
      const hint = suggestClosest(itemName, items);
      const suffix = hint ? ` Did you mean Enum.${enumName}.${hint}?` : '';
      return {
        ok: false,
        text: `Enum.${enumName}.${itemName} does not exist.${suffix}`,
        data: { error: 'unknown-enum-item', query: `Enum.${enumName}.${itemName}`, suggestion: hint ? `Enum.${enumName}.${hint}` : null },
      };
    }
    return {
      ok: true,
      text: `Enum.${enumName}.${itemName} (valid)`,
      data: { kind: 'enum-item', enum: enumName, item: itemName },
    };
  }

  return {
    ok: true,
    text: `Enum.${enumName} (${items.length} items)\n  ${items.join(', ')}`,
    data: { kind: 'enum', enum: enumName, items },
  };
}

function lookupMember(className, memberName, helpers) {
  const cls = helpers.classes[className];
  if (!cls) {
    const hint = suggestClosest(className, helpers.allClassNames);
    const suffix = hint ? ` Did you mean ${hint}?` : '';
    return {
      ok: false,
      text: `Class ${className} does not exist.${suffix}`,
      data: { error: 'unknown-class', query: className, suggestion: hint || null },
    };
  }

  const members = helpers.getAllMembers(className);
  const found = members.get(memberName);
  if (!found) {
    const hint = suggestClosest(memberName, members.keys());
    const suffix = hint ? ` Did you mean ${className}.${hint}?` : '';
    return {
      ok: false,
      text: `${className} has no member ${memberName}.${suffix}`,
      data: { error: 'unknown-member', className, memberName, suggestion: hint ? `${className}.${hint}` : null },
    };
  }

  const { tuple, owner } = found;
  const [kind, readSec, writeSec, flags, ts, typeName, paramsSig, preferred] = tuple;
  const kindName = MEMBER_KIND_NAMES[kind] || 'Member';
  const readSecName = SECURITY_NAMES[readSec] || 'Unknown';
  const writeSecName = SECURITY_NAMES[writeSec] || 'Unknown';
  const tsName = THREAD_SAFETY_NAMES[ts] || 'Unsafe';
  const flagNames = formatFlagNames(flags);
  const signature = formatMemberSignature(memberName, tuple);

  const lines = [
    `${owner}.${signature} [${kindName}]`,
    `  Security: ${readSec === writeSec ? readSecName : `read=${readSecName}, write=${writeSecName}`}`,
    `  ThreadSafety: ${tsName}`,
  ];
  if (flagNames.length > 0) lines.push(`  Flags: ${flagNames.join(', ')}`);
  if (preferred) lines.push(`  Preferred: ${preferred}`);

  return {
    ok: true,
    text: lines.join('\n'),
    data: {
      kind: 'member',
      className,
      owner,
      member: memberName,
      memberType: kindName,
      signature,
      returnOrValueType: typeName || null,
      parameters: paramsSig || null,
      security: { read: readSecName, write: writeSecName },
      threadSafety: tsName,
      flags: flagNames,
      preferred: preferred || null,
    },
  };
}

function lookupClass(className, helpers, options = {}) {
  const cls = helpers.classes[className];
  if (!cls) {
    const hint = suggestClosest(className, helpers.allClassNames);
    const suffix = hint ? ` Did you mean ${hint}?` : '';
    return {
      ok: false,
      text: `Class ${className} does not exist.${suffix}`,
      data: { error: 'unknown-class', query: className, suggestion: hint || null },
    };
  }

  const chain = getSuperclassChain(className, helpers.classes);
  const tags = [cls.c === 1 ? 'Creatable' : 'NotCreatable'];
  if (cls.sv === 1) tags.push('Service');
  if (cls.d === 1) tags.push('Deprecated');

  const ownNames = Object.keys(cls.m).sort();
  const allMembers = helpers.getAllMembers(className);
  const shownNames = options.all ? [...allMembers.keys()].sort() : ownNames.slice(0, 30);

  const lines = [
    `${className} [${tags.join(', ')}]`,
    `  Inherits: ${chain.length > 1 ? chain.slice(1).join(' -> ') : '(root)'}`,
    `  Members: ${ownNames.length} own, ${allMembers.size} total`,
  ];

  if (shownNames.length > 0) {
    lines.push(options.all ? '  All members:' : '  Own members:');
    for (const name of shownNames) {
      const info = allMembers.get(name);
      const kindName = MEMBER_KIND_NAMES[info.tuple[0]] || 'Member';
      lines.push(`    ${formatMemberSignature(name, info.tuple)} [${kindName}]`);
    }
    if (!options.all && ownNames.length > shownNames.length) {
      lines.push(`    ... (${ownNames.length - shownNames.length} more; pass --all to list everything)`);
    }
  }

  return {
    ok: true,
    text: lines.join('\n'),
    data: {
      kind: 'class',
      className,
      tags,
      inherits: chain.slice(1),
      ownMemberCount: ownNames.length,
      totalMemberCount: allMembers.size,
      members: shownNames,
    },
  };
}

/**
 * Queries the compiled API index for a class, member (Class.Member or Class:Member), or enum.
 */
export function lookupApi(rawQuery, index, options = {}) {
  const query = (rawQuery || '').trim();
  if (!query) {
    return {
      ok: false,
      text: 'Usage: rbx-api-guard lookup <Class | Class.Member | Enum.Name[.Item]>',
      data: { error: 'empty-query' },
    };
  }

  const helpers = createIndexHelpers(index);

  if (query.startsWith('Enum.')) {
    return lookupEnum(query.split('.'), helpers);
  }

  const memberMatch = /^([A-Za-z_][A-Za-z0-9_]*)[.:]([A-Za-z_][A-Za-z0-9_]*)$/.exec(query);
  if (memberMatch) {
    return lookupMember(memberMatch[1], memberMatch[2], helpers);
  }

  return lookupClass(query, helpers, options);
}
