// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// ios/TwinDesk/Core/LibraryQueue.swift, as android's LibraryQueueTest. Run: ios/tests/library/run.sh
import Foundation
var bad = 0
func check(_ ok: Bool, _ what: String) { if !ok { bad += 1; print("FAIL \(what)") } }
func id(_ n: Int) -> String { let h = String(n, radix: 16); return String(repeating: "0", count: 20 - h.count) + h }
let l = (1...10).map(id)

var q = LibraryQueue()
q.set(l + ["x", id(3).uppercased() + "A"], 99); check(q.ids == l && q.at == 9, "only ids, and a place that is there")
q.set(l, 2); check(q.id == id(3) && q.after(2) == [id(4), id(5)], "what comes")
q.shuffle(true); check(q.id == id(3) && Array(q.ids[...2]) == Array(l[...2]) && Set(q.ids) == Set(l), "mixed: only what comes")
let o = q.order()!; check(o.map { q.ids[$0] } == l, "its order goes along")
var r = LibraryQueue(); r.set(q.ids, q.at, mix: true, order: o); r.shuffle(false); check(r.ids == l && r.id == id(3), "and is back elsewhere")
q.shuffle(false); check(q.ids == l && q.at == 2, "unmixed: as before")
q.set(l, 9); check(!q.next(byItself: true), "the end"); q.again("all"); check(q.next(byItself: true) && q.at == 0, "all again")
q.set(l, 8); check(q.after(5) == [id(10), id(1), id(2), id(3), id(4)], "what comes, round again")
q.again("one"); check(q.next(byItself: true) && q.at == 8 && q.after(3).isEmpty, "this one again"); check(q.next(byItself: false) && q.at == 9, "but not when asked"); q.again("nonsense"); check(q.rep == "one", "unknown: as it was")
q.again("off"); q.set(l, 2); check(q.add([id(20)], next: true) && q.ids[3] == id(20) && q.add([id(21)], next: false) && q.ids.last == id(21), "added")
check(!q.take(2, id(3)) && !q.take(1, id(9)) && q.take(0, id(1)) && q.at == 1 && q.id == id(3), "taken out, not the one that plays")
q.clear(keep: true); check(q.ids == [id(3)] && q.at == 0, "cleared but for this one"); q.clear(keep: false); check(q.id == "" && !q.next(byItself: false) && !q.go(0) && !q.prev(), "empty")
check(q.add(l, next: true) && q.ids == l, "added to none")
q.set((0..<4999).map(id), 0); check(!q.add([id(1), id(2)], next: false) && q.ids.count == 4999, "full")
var same = LibraryQueue(); same.set([id(1), id(1), id(2)], 0); same.shuffle(true); check(same.order().map { Set($0).count } == 3, "one song twice")
var back = LibraryQueue(); back.restore(l, 3, mix: true, rep: "all", was: Array(l.reversed())); check(back.order() != nil && back.rep == "all", "as it was left"); back.restore(l, 3, mix: true, rep: "", was: [id(1)]); check(back.order() == nil, "a wrong order isn't kept")

var p = LibraryParts()
check(p.until(5) == 5 && p.missing(0, 100) == 0 && !p.whole(100) && !p.whole(0), "nothing yet")
p.add(0, 10); p.add(20, 30); check(p.until(3) == 10 && p.until(10) == 10 && p.hole(10, 100) == 20 && p.missing(25, 100) == 30, "holes")
p.add(10, 20); check(p.until(0) == 30, "joined"); p.add(90, 100); check(p.missing(95, 100) == 30 && p.hole(30, 100) == 90, "from the end back to the first hole")
p.add(25, 95); check(p.whole(100) && p.missing(50, 100) == nil, "whole"); p.add(5, 5); check(p.whole(100), "nothing added")
// Any order of pieces ends whole.
for _ in 0..<200 { var x = LibraryParts(); for k in (0..<40).shuffled() { x.add(k * 7, k * 7 + 7 + Int.random(in: 0...9)) }; check(x.whole(280), "any order") }
print(bad == 0 ? "library: ok" : "library: \(bad) failed"); exit(bad == 0 ? 0 : 1)
