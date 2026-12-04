import { describe, expect, it } from "vitest";
import { cheminMorceau, chrono, formatEnregistrement, messageMicro, microParDefaut, ordonnerMorceaux } from "@/lib/appels/enregistreur";

describe("enregistrement dans le navigateur", () => {
  it("choisit le format que le navigateur sait enregistrer", () => {
    expect(formatEnregistrement(() => true)).toEqual({ mime: "audio/webm;codecs=opus", ext: "webm" });
    // Safari et iPhone : pas de WebM
    expect(formatEnregistrement((m) => m === "audio/mp4")).toEqual({ mime: "audio/mp4", ext: "mp4" });
    expect(formatEnregistrement(() => false)).toBeNull();
  });

  it("numérote les morceaux pour que l'ordre alphabétique soit celui de l'appel", () => {
    expect(cheminMorceau("abc", 0)).toBe("abc/morceaux/00000.part");
    expect(cheminMorceau("abc", 123)).toBe("abc/morceaux/00123.part");
    expect(ordonnerMorceaux(["00010.part", "00002.part", "00001.part", ".emptyFolderPlaceholder", "autre.txt"])).toEqual([
      "00001.part",
      "00002.part",
      "00010.part",
    ]);
  });

  it("affiche la durée de l'enregistrement", () => {
    expect(chrono(0)).toBe("00:00");
    expect(chrono(462_000)).toBe("07:42");
    expect(chrono(3_725_000)).toBe("1:02:05");
  });

  it("explique pourquoi le micro ne démarre pas", () => {
    expect(messageMicro(new DOMException("", "NotAllowedError"))).toMatch(/bloqué/);
    expect(messageMicro(new DOMException("", "NotFoundError"))).toMatch(/Aucun micro/);
    expect(messageMicro(new DOMException("", "NotReadableError"))).toMatch(/déjà utilisé/);
    expect(messageMicro(new Error("x"))).toMatch(/n'a pas pu démarrer/);
  });
});

describe("choix du micro", () => {
  it("propose d'abord le micro choisi par l'appareil, sinon le premier de la liste", () => {
    expect(microParDefaut([{ id: "iphone", nom: "Micro de l'iPhone" }, { id: "default", nom: "Micro MacBook Pro" }])).toBe("default");
    expect(microParDefaut([{ id: "a", nom: "Micro A" }, { id: "b", nom: "Micro B" }])).toBe("a");
    expect(microParDefaut([])).toBeUndefined();
  });
});
