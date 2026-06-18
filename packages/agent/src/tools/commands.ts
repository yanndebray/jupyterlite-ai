import { CommandRegistry } from '@lumino/commands';
import { Widget } from '@lumino/widgets';
import { tool } from 'ai';
import { z } from 'zod';

import type { IAISettingsModel, ITool } from '../tokens';

interface ICommandEntry {
  id: string;
  label?: string;
  caption?: string;
  description?: string;
  args?: any;
}

interface ISearchableField {
  value?: string;
  weight: number;
}

/**
 * Search commands using case-insensitive term matching across command metadata.
 *
 * Multi-word queries are split into individual terms, and every term must be
 * contained in at least one searchable field. Results are ranked by stronger
 * field matches while keeping a stable fallback order.
 */
function searchCommands(
  commands: ICommandEntry[],
  query: string
): ICommandEntry[] {
  const normalizedQuery = query.trim().toLowerCase();
  if (!normalizedQuery) {
    return commands;
  }

  const terms = normalizedQuery.split(/\s+/).filter(Boolean);

  return commands
    .map((command, index) => {
      const fields: ISearchableField[] = [
        { value: command.label, weight: 4 },
        { value: command.caption, weight: 3 },
        { value: command.id, weight: 2 },
        { value: command.description, weight: 1 }
      ];

      const normalizedFields = fields.map(field => ({
        normalizedValue: field.value?.toLowerCase() ?? '',
        weight: field.weight
      }));

      const matchesAllTerms = terms.every(term =>
        normalizedFields.some(field => field.normalizedValue.includes(term))
      );

      if (!matchesAllTerms) {
        return null;
      }

      const score = normalizedFields.reduce((total, field) => {
        if (!field.normalizedValue) {
          return total;
        }

        let fieldScore = 0;
        if (field.normalizedValue.includes(normalizedQuery)) {
          fieldScore += field.weight * 4;
        } else {
          fieldScore +=
            terms.filter(term => field.normalizedValue.includes(term)).length *
            field.weight;
        }

        return total + fieldScore;
      }, 0);

      return { command, index, score };
    })
    .filter(
      (
        result
      ): result is {
        command: ICommandEntry;
        index: number;
        score: number;
      } => result !== null
    )
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map(result => result.command);
}

/**
 * Suggest the closest existing commands for a (likely mistyped) command id.
 *
 * Unlike {@link searchCommands}, this does not require every token to match.
 * It scores each command by how many tokens of the bad id it shares, with a
 * bonus for sharing the same namespace, so the model can self-correct from a
 * single failed call instead of issuing another discovery round-trip.
 */
function suggestCommands(
  commands: CommandRegistry,
  badId: string,
  limit = 5
): Array<{ id: string; label?: string }> {
  const tokens = badId
    .toLowerCase()
    .split(/[:\-_\s]+/)
    .filter(Boolean);
  const namespace = badId.includes(':') ? badId.split(':')[0] : '';

  return commands
    .listCommands()
    .map(id => {
      const label = commands.label(id) || '';
      const caption = commands.caption(id) || '';
      const haystack = `${id} ${label} ${caption}`.toLowerCase();
      let score = 0;
      for (const token of tokens) {
        if (haystack.includes(token)) {
          score += token.length;
        }
      }
      if (namespace && id.startsWith(`${namespace}:`)) {
        score += 5;
      }
      return { id, label: label || undefined, score };
    })
    .filter(entry => entry.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ id, label }) => ({ id, label }));
}

/**
 * Create a tool to discover all available commands and their metadata
 */
export function createDiscoverCommandsTool(commands: CommandRegistry): ITool {
  return tool({
    title: 'Discover Commands',
    description:
      'Discover all available JupyterLab commands with their metadata, arguments, and descriptions',
    inputSchema: z.object({
      query: z
        .string()
        .optional()
        .nullable()
        .describe(
          'Optional search query to filter commands. Supports multi-word queries (whitespace-separated) by requiring each word to be contained in the command id, label, caption, or description. Leave empty to list all commands.'
        )
    }),
    execute: async (input: { query?: string | null }) => {
      const { query } = input;

      // Build lightweight metadata first (cheap, synchronous) so we can filter
      // before doing the expensive per-command `describedBy` lookups.
      const baseCommands: ICommandEntry[] = commands.listCommands().map(id => ({
        id,
        label: commands.label(id) || undefined,
        caption: commands.caption(id) || undefined,
        description: commands.usage(id) || undefined
      }));

      const matched = query
        ? searchCommands(baseCommands, query)
        : baseCommands;

      // Resolve argument schemas only for the matched commands, and in
      // parallel, instead of serially for every command in the registry.
      const commandList = await Promise.all(
        matched.map(async command => ({
          ...command,
          args: (await commands.describedBy(command.id))?.args || undefined
        }))
      );

      return {
        success: true,
        commandCount: commandList.length,
        commands: commandList
      };
    }
  });
}

/**
 * Create a tool to execute a specific JupyterLab command.
 * Commands in the settings' commandsRequiringApproval list will need approval.
 */
export function createExecuteCommandTool(
  commands: CommandRegistry,
  settingsModel: IAISettingsModel
): ITool {
  return tool({
    title: 'Execute Command',
    description:
      'Execute a specific JupyterLab command with optional arguments',
    inputSchema: z.object({
      commandId: z.string().describe('The ID of the command to execute'),
      args: z
        .record(z.string(), z.unknown())
        .optional()
        .describe(
          'Optional arguments object to pass to the command (must be an object, not a string)'
        )
    }),
    needsApproval: (input: { commandId: string; args?: any }) => {
      const commandsRequiringApproval =
        settingsModel.config.commandsRequiringApproval || [];
      return commandsRequiringApproval.includes(input.commandId);
    },
    execute: async (input: { commandId: string; args?: any }) => {
      const { commandId, args } = input;

      // Check if command exists. On a miss, suggest the closest matches so the
      // model can correct itself without a separate discover_commands call.
      if (!commands.hasCommand(commandId)) {
        const suggestions = suggestCommands(commands, commandId);
        return {
          success: false,
          error: `Command '${commandId}' does not exist.`,
          suggestions,
          hint: suggestions.length
            ? 'Did you mean one of the suggested commands? Retry execute_command with the correct id, or call discover_commands to search.'
            : "Call discover_commands with a query (for file/notebook tasks use 'jupyterlab-ai-commands') to find the correct command id."
        };
      }

      let result: unknown;
      try {
        // Execute the command
        result = await commands.execute(commandId, args);
      } catch (error) {
        // Surface the command's expected argument schema so the model can fix
        // bad/missing args in place rather than blindly retrying.
        let expectedArgs: unknown;
        try {
          expectedArgs = (await commands.describedBy(commandId))?.args;
        } catch {
          // describedBy is best-effort; ignore lookup failures.
        }
        return {
          success: false,
          commandId,
          error: error instanceof Error ? error.message : String(error),
          providedArgs: args ?? null,
          ...(expectedArgs ? { expectedArgs } : {}),
          hint: 'The command threw while executing. Compare providedArgs against expectedArgs (when present) and retry with corrected arguments.'
        };
      }

      // Handle actual Lumino widgets specially by extracting id and title.
      // Avoid collapsing plain command results that happen to contain an `id` field.
      let serializedResult;
      if (result instanceof Widget) {
        serializedResult = {
          id: result.id,
          title: result.title?.label || result.title
        };
      } else {
        // For other objects, try JSON serialization with fallback
        try {
          serializedResult = JSON.parse(JSON.stringify(result));
        } catch {
          serializedResult = result
            ? '[Complex object - cannot serialize]'
            : 'Command executed successfully';
        }
      }

      return {
        success: true,
        commandId,
        result: serializedResult
      };
    }
  });
}
