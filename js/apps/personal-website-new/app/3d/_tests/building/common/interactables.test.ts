import { describe, expect, it } from "vitest";
import { Group, Mesh } from "three";
import { findInteractable, pressTargetsIn } from "@/app/3d/_components/building/common/interactables";
import type { Interactable } from "@/app/3d/_components/building/common/buildingConfig";

const node = (name: string, ...children: Group[]) => {
  const g = new Group();
  g.name = name;
  children.forEach((c) => g.add(c));
  return g;
};
const mesh = (name: string) => {
  const m = new Mesh();
  m.name = name;
  return m as unknown as Group;
};
const press: Interactable = { action: { type: "door", command: "toggle" }, label: "Call the lift", hitArea: ["F2_Door_control_panel"] };
const floorButton = (n: number): Interactable => ({ action: { type: "floor", floor: n }, label: `Floor ${n}` });

describe("which object a hit presses", () => {
  // As the GLBs come: each top node is named after its Blender scene ("Floor 1" → "Floor_1"),
  // floor 2's full-collection export adds a "Floor_2" collection node, and the lift's floor
  // buttons are also called Floor_1 and Floor_2.
  const liftButton1 = mesh("Floor_1");
  const shell = node("Floor_1", node("Door", liftButton1, mesh("Floor_2"), mesh("Elevator_car")));
  const callButton = mesh("F2_Door_Button");
  const plate = mesh("F2_Door_control_panel");
  const sofa = mesh("F2_Sofa_base");
  const screen = mesh("F2_Projector_screen");
  const floor = node("Floor_2", node("Floor_2", node("F2_Furniture", sofa, screen), node("F2_Landing", callButton, plate)));
  // As the building registers them: the lift's buttons in the lift's GLB, the floor's in the floor's.
  const targets = new Map([
    ...pressTargetsIn(shell, { Floor_1: floorButton(1), Floor_2: floorButton(2) }),
    ...pressTargetsIn(floor, { F2_Door_Button: press }),
  ]);

  it("furniture, walls and screens press nothing, though their parents share a button's name", () => {
    expect(findInteractable(sofa, targets)).toBeNull();
    expect(findInteractable(screen, targets)).toBeNull();
    expect(findInteractable(shell.children[0].children[2], targets)).toBeNull(); // the car
  });

  it("the lift's floor button presses itself", () => {
    expect(findInteractable(liftButton1, targets)).toBe(liftButton1);
  });

  it("the call button, and the plate round it, press the call button", () => {
    expect(findInteractable(callButton, targets)).toBe(callButton);
    expect(findInteractable(plate, targets)).toBe(callButton);
  });
});
