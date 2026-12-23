import { SidebarProjectSortOrder } from "@t3tools/contracts/settings";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { ArrowUpDownIcon } from "lucide-react";

import type { SidebarProjectSnapshot } from "~/sidebarProjectGrouping";
import { getProjectFoldersExpansionState } from "../Sidebar.logic";
import {
  Menu,
  MenuCheckboxItem,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "../ui/menu";
import { SidebarHeaderIconButton } from "./SidebarThreadHeader";

const isProjectSortOrder = Schema.is(SidebarProjectSortOrder);

export interface SidebarProjectOrganizeMenuProps {
  readonly sortOrder: SidebarProjectSortOrder;
  readonly onChangeSortOrder: (sortOrder: SidebarProjectSortOrder) => void;
  readonly boringSidebarEnabled: boolean;
  readonly onToggleBoringSidebar: (enabled: boolean) => void;
  readonly boringSidebarAccordion: boolean;
  readonly onToggleAccordion: (enabled: boolean) => void;
  // The project folders the sidebar currently lists; empty outside folder mode.
  readonly folders: readonly SidebarProjectSnapshot[];
  readonly projectExpandedById: Readonly<Record<string, boolean>>;
  // The folder holding the viewed thread, kept open by the "other projects" actions.
  readonly activeProjectGroup: SidebarProjectSnapshot | null;
  readonly onCollapseOtherProjects: (group: SidebarProjectSnapshot) => void;
  readonly onOpenOtherProjects: (group: SidebarProjectSnapshot) => void;
  readonly onCollapseAllProjects: () => void;
  readonly onOpenAllProjects: () => void;
}

/**
 * Sidebar header dropdown for sorting projects and organizing project folders. Isolated like
 * `SidebarProjectScopeMenu` so open state never re-renders thread rows.
 */
export function SidebarProjectOrganizeMenu({
  sortOrder,
  onChangeSortOrder,
  boringSidebarEnabled,
  onToggleBoringSidebar,
  boringSidebarAccordion,
  onToggleAccordion,
  folders,
  projectExpandedById,
  activeProjectGroup,
  onCollapseOtherProjects,
  onOpenOtherProjects,
  onCollapseAllProjects,
  onOpenAllProjects,
}: SidebarProjectOrganizeMenuProps) {
  const gt = useGT();
  const sortLabel =
    sortOrder === "created_at"
      ? gt`Sort: Newest`
      : sortOrder === "manual"
        ? gt`Sort: Manual`
        : gt`Sort: Recent`;
  const allState = getProjectFoldersExpansionState(folders, projectExpandedById);
  const otherState = getProjectFoldersExpansionState(
    folders,
    projectExpandedById,
    activeProjectGroup?.projectKey,
  );

  return (
    <Menu>
      <MenuTrigger
        render={
          <SidebarHeaderIconButton label={gt`Sort and organize projects`} tooltip={sortLabel} />
        }
      >
        <ArrowUpDownIcon />
      </MenuTrigger>
      <MenuPopup align="end">
        <MenuGroup>
          <MenuGroupLabel>{gt`Sort projects`}</MenuGroupLabel>
          <MenuRadioGroup
            value={sortOrder}
            onValueChange={(value) => {
              if (isProjectSortOrder(value)) onChangeSortOrder(value);
            }}
          >
            <MenuRadioItem value="updated_at">{gt`Recent`}</MenuRadioItem>
            <MenuRadioItem value="created_at">{gt`Newest`}</MenuRadioItem>
            <MenuRadioItem value="manual">{gt`Manual (drag order)`}</MenuRadioItem>
          </MenuRadioGroup>
        </MenuGroup>
        <MenuSeparator />
        <MenuGroup>
          <MenuGroupLabel>{gt`Project folders`}</MenuGroupLabel>
          <MenuCheckboxItem checked={boringSidebarEnabled} onCheckedChange={onToggleBoringSidebar}>
            {gt`Group by project`}
          </MenuCheckboxItem>
          {boringSidebarEnabled ? (
            <MenuCheckboxItem checked={boringSidebarAccordion} onCheckedChange={onToggleAccordion}>
              {gt`Accordion mode`}
            </MenuCheckboxItem>
          ) : null}
          {boringSidebarEnabled && folders.length > 0 ? (
            <>
              <MenuSeparator />
              {activeProjectGroup && otherState.hasFolders ? (
                <>
                  <MenuItem
                    disabled={!otherState.anyExpanded}
                    onClick={() => onCollapseOtherProjects(activeProjectGroup)}
                  >
                    {gt`Collapse all other projects`}
                  </MenuItem>
                  <MenuItem
                    disabled={!otherState.anyCollapsed}
                    onClick={() => onOpenOtherProjects(activeProjectGroup)}
                  >
                    {gt`Open all other projects`}
                  </MenuItem>
                </>
              ) : null}
              <MenuItem disabled={!allState.anyExpanded} onClick={onCollapseAllProjects}>
                {gt`Collapse all projects`}
              </MenuItem>
              <MenuItem disabled={!allState.anyCollapsed} onClick={onOpenAllProjects}>
                {gt`Open all projects`}
              </MenuItem>
            </>
          ) : null}
        </MenuGroup>
      </MenuPopup>
    </Menu>
  );
}
