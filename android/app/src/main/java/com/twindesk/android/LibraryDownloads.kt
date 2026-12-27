// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Songs kept on this phone, to play without a connection: a song, an album, an artist, a playlist, or whatever a search
// finds. They come after what plays, through the same line (LibraryPlayer.kt), only on Wi-Fi unless told otherwise, up to
// a limit; each with its details and its cover. A playlist downloaded is followed: a song added to it on a computer comes
// too. Main thread, but for the files.
package com.twindesk.android

import android.os.Handler
import android.os.Looper
import android.util.Base64
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.concurrent.Executors

class LibraryDownloads(private val core: Core, private val lib: Library) {
    companion object {
        val LIMITS = listOf(1, 2, 5, 10, 20, 50, 100) // GB
        private const val FREE = 1_000_000_000L // left for the phone itself
        private const val AGAIN_MS = 60_000L
    }
    val dir = File(core.ctx.filesDir, "library").apply { mkdirs() }
    private val index = File(core.ctx.filesDir, "library-downloads.json")
    private val main = Handler(Looper.getMainLooper())
    private val files = Executors.newSingleThreadExecutor { r -> Thread(r, "td-library-kept").apply { isDaemon = true } }
    val shelf = LibraryShelf()
    private val line = LinkedHashMap<String, JSONObject>() // on the way: id → its details
    private val later = HashMap<String, Pair<Int, Long>>() // tried in vain: how often, and when again
    var used = 0L; private set
    var version = 0; private set
    var full = false; private set
    val waiting: Int get() = line.size

    init {
        runCatching {
            val j = JSONObject(index.readText())
            val there = dir.listFiles().orEmpty().associate { it.name to it.length() }
            for (n in there.keys) if (n.endsWith(".part")) File(dir, n).delete()
            for (r in j.optJSONArray("songs").objs()) { val n = there[r.optString("i")] ?: 0; if (n > 0) { shelf.put(r); used += n } }
            for (r in j.optJSONArray("line").objs()) if (r.optString("i") !in shelf) line[r.optString("i")] = r
            for (l in j.optJSONArray("lists").objs()) { val a = l.optJSONArray("ids") ?: JSONArray(); shelf.lists[l.optString("id")] = LibraryShelf.Playlist(l.optString("id"), l.optString("name"), List(a.length()) { a.optString(it) }) }
        }.onFailure { if (index.exists()) Log.w("TwinDesk", "library downloads: ${it.message}") }
    }
    operator fun contains(id: String) = id in shelf
    fun coming(id: String) = id in line
    fun file(id: String) = File(dir, id)

    private var saving = false
    private fun changed() {
        version++; core.changed()
        if (saving) return
        saving = true
        main.postDelayed({
            saving = false
            val songs = shelf.ids.mapNotNull(shelf::row); val on = line.values.toList(); val lists = shelf.lists.values.toList()
            files.execute {
                runCatching {
                    val j = JSONObject().put("songs", JSONArray(songs)).put("line", JSONArray(on)).put("lists", JSONArray(lists.map { JSONObject().put("id", it.id).put("name", it.name).put("ids", JSONArray(it.ids)) }))
                    val n = File(index.path + ".new"); n.writeText(j.toString()); n.renameTo(index)
                }.onFailure { Log.w("TwinDesk", "library downloads: ${it.message}") }
            }
        }, 500)
    }

    val limit: Int get() = core.store.prefsString("library.limit", "5").toIntOrNull() ?: 5
    fun setLimit(gb: Int) { core.store.setPrefsString("library.limit", "$gb"); full = false; core.changed(); lib.phone.wake() }

    // ---- what to download ----

    // All a view shows; name: the playlist's, when it's one.
    fun add(query: JSONObject, name: String = "", done: (Int, String?) -> Unit) {
        val list = query.optJSONObject("by")?.optString("list").orEmpty()
        lib.ask("ids", "q" to JSONObject(query.toString()).put("all", true)) { d, e ->
            val a = (d as? JSONObject)?.optJSONArray("ids") ?: return@ask done(0, e ?: "?")
            val ids = List(a.length()) { a.optString(it) }
            if (list.isNotEmpty() && query.optString("q").isBlank()) { shelf.lists[list] = LibraryShelf.Playlist(list, name, ids); changed() }
            take(ids, done)
        }
    }
    fun take(ids: List<String>, done: (Int, String?) -> Unit = { _, _ -> }) {
        full = false
        val none = ids.filter { it !in shelf && it !in line }.distinct()
        var left = (none.size + 299) / 300; var n = 0; var bad: String? = null
        if (left == 0) return done(0, null)
        for (part in none.chunked(300)) lib.lib("rows", JSONArray(part)) { d, e -> // an answer holds no more
            if (d == null) bad = e
            for (r in (d as? JSONArray).objs()) { val id = r.optString("i"); if (id !in shelf && r.optInt("v") != 1 && r.optInt("z") != 1 && r.optInt("gone") != 1) { line[id] = r; n++ } }
            changed(); lib.phone.wake()
            if (--left == 0) done(n, bad)
        }
    }
    fun remove(ids: Collection<String>) {
        for (id in ids.toList()) {
            line.remove(id); later.remove(id)
            if (id in shelf) { shelf.remove(id); val f = file(id); used = maxOf(0, used - f.length()); f.delete(); cover(id).delete() }
        }
        val gone = shelf.lists.values.filter { l -> l.ids.none { it in shelf || it in line } }; for (l in gone) shelf.lists.remove(l.id)
        full = false; changed()
    }
    fun removeAll() { shelf.lists.clear(); remove(shelf.ids + line.keys) }
    fun cancel() { line.clear(); later.clear(); full = false; changed() }

    // The playlists here, as they are on the computers now.
    private var seen = -1
    fun follow() {
        val rev = lib.sum?.rev ?: return
        if (rev == seen || shelf.lists.isEmpty() || !lib.phone.canPlay) return
        seen = rev
        for (l in shelf.lists.values.toList()) {
            val name = lib.sum?.lists?.firstOrNull { it.first == l.id }?.second ?: continue // deleted there: it stays here
            lib.ask("ids", "q" to JSONObject().put("by", JSONObject().put("list", l.id)).put("all", true)) { d, _ ->
                val a = (d as? JSONObject)?.optJSONArray("ids") ?: return@ask
                val ids = List(a.length()) { a.optString(it) }
                if (shelf.lists[l.id] == null || (ids == l.ids && name == l.name)) return@ask
                shelf.lists[l.id] = LibraryShelf.Playlist(l.id, name, ids); changed(); take(ids - l.ids.toSet()) // not those taken off this phone before
            }
        }
    }

    // ---- the line (LibraryPlayer.fetch) ----

    fun next(): String? {
        if (full) return null
        val now = System.currentTimeMillis()
        return line.keys.firstOrNull { (later[it]?.second ?: 0) <= now }
    }
    // Is there room for one of this size? No: said once, and the rest waits.
    fun fits(size: Long): Boolean {
        if (used + size <= limit * 1_000_000_000L && dir.usableSpace - size > FREE) return true
        if (!full) { full = true; lib.said(tr("The limit for downloads is reached.")); core.changed() }
        return false
    }
    fun done(id: String) {
        val r = line.remove(id); later.remove(id)
        val f = file(id)
        if (r == null) { if (id !in shelf) f.delete(); return } // cancelled meanwhile
        used += f.length(); shelf.put(r); changed()
        if (r.optInt("c") == 1) lib.ask("pic", "id" to id, "big" to true) { d, _ ->
            val b = (d as? JSONObject)?.optString("b").orEmpty()
            if (b.isNotEmpty()) files.execute { runCatching { if (f.exists()) cover(id).writeBytes(Base64.decode(b, Base64.DEFAULT)) } }
        }
    }
    fun missed(id: String, why: String) {
        val n = (later[id]?.first ?: 0) + 1
        later[id] = n to System.currentTimeMillis() + AGAIN_MS * n
        if (n >= 5) { val r = line.remove(id); later.remove(id); changed(); Log.w("TwinDesk", "library download $id: $why"); lib.said(tr("“{song}” couldn’t be downloaded.", "song" to (r?.optString("t") ?: ""))) }
    }
    fun cover(id: String) = File(dir, "$id.jpg")

    // The library's questions, answered from here.
    fun answer(op: String, d: JSONObject): Pair<Any?, String?> {
        if (op == "ids") return shelf.ids(JSONObject((d.optJSONObject("q") ?: JSONObject()).toString()).apply { for (k in listOf("from", "pos", "mix")) if (d.has(k)) put(k, d.get(k)) }) to null
        val a = d.optJSONArray("args") ?: JSONArray(); val o = a.optJSONObject(0) ?: JSONObject()
        return when (d.optString("call")) {
            "list" -> shelf.list(o) to null
            "groups" -> shelf.groups(o) to null
            "rows" -> { val l = a.optJSONArray(0) ?: JSONArray(); shelf.rows(List(l.length()) { l.optString(it) }) to null }
            else -> null to tr("Not connected")
        }
    }
}
