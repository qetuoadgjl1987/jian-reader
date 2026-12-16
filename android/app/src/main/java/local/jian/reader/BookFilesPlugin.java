package local.jian.reader;

import android.app.Activity;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;
import android.util.Base64;
import androidx.activity.result.ActivityResult;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashSet;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;

@CapacitorPlugin(name = "BookFiles")
public class BookFilesPlugin extends Plugin {
    private static class Source {
        final Uri uri;
        InputStream stream;
        long offset = 0;
        Source(Uri uri) { this.uri = uri; }
    }
    private final Map<String, Source> sources = new HashMap<>();

    @PluginMethod
    public void pick(PluginCall call) {
        String mode = call.getString("mode", "books");
        if (!mode.equals("books") && !mode.equals("backup") && !mode.equals("relocate")) { call.reject("无效的文件选择操作。"); return; }
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType(mode.equals("backup") ? "application/json" : "*/*");
        intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, mode.equals("books"));
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        startActivityForResult(call, intent, "selected");
    }

    @ActivityCallback
    private void selected(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) { call.resolve(new JSObject().put("cancelled", true)); return; }
        try {
            Intent data = result.getData();
            LinkedHashSet<Uri> uris = new LinkedHashSet<>();
            if (data.getClipData() != null) for (int i = 0; i < data.getClipData().getItemCount(); i++) uris.add(data.getClipData().getItemAt(i).getUri());
            else if (data.getData() != null) uris.add(data.getData());
            if (uris.size() > BookFilePolicy.MAX_SELECTION) { call.reject("每次最多导入 100 个文件。"); return; }
            JSArray files = new JSArray();
            for (Uri uri : uris) {
                String name = "未命名文件"; long size = -1;
                try (Cursor cursor = getContext().getContentResolver().query(uri, new String[]{OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE}, null, null, null)) {
                    if (cursor != null && cursor.moveToFirst()) {
                        int column = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME); if (column >= 0 && !cursor.isNull(column)) name = cursor.getString(column);
                        column = cursor.getColumnIndex(OpenableColumns.SIZE); if (column >= 0 && !cursor.isNull(column)) size = cursor.getLong(column);
                    }
                }
                String token = UUID.randomUUID().toString();
                synchronized (sources) { sources.put(token, new Source(uri)); }
                files.put(new JSObject().put("token", token).put("name", name).put("size", size).put("identity", uri.toString()));
            }
            call.resolve(new JSObject().put("files", files));
        } catch (Exception error) { call.reject("无法选择文件，请重试。", error); }
    }

    @PluginMethod
    public void readPart(PluginCall call) {
        synchronized (sources) {
            Source source = sources.get(call.getString("token", ""));
            if (source == null) { call.reject("文件授权已失效，请重新选择。"); return; }
            // Capacitor getLong ignores the Integer values Android JSON uses for small offsets.
            Object offset = call.getData().opt("offset");
            int length = call.getInt("length", -1);
            if (!BookFilePolicy.readAllowed(source.offset, offset, length)) { call.reject("无效的分段读取请求。"); return; }
            try {
                if (source.stream == null) source.stream = getContext().getContentResolver().openInputStream(source.uri);
                if (source.stream == null) throw new java.io.IOException("Unavailable stream");
                byte[] bytes = new byte[length]; int count = 0;
                while (count < length) { int read = source.stream.read(bytes, count, length - count); if (read < 0) break; if (read == 0) break; count += read; }
                source.offset += count;
                call.resolve(new JSObject().put("data", Base64.encodeToString(bytes, 0, count, Base64.NO_WRAP)).put("done", count < length));
            } catch (Exception error) { call.reject("无法读取所选文件。", error); }
        }
    }

    @PluginMethod
    public void release(PluginCall call) {
        synchronized (sources) {
            Source source = sources.remove(call.getString("token", ""));
            if (source != null && source.stream != null) try { source.stream.close(); } catch (Exception ignored) {}
        }
        call.resolve();
    }

    @PluginMethod
    public void exportBackup(PluginCall call) {
        String data = call.getString("data");
        if (data == null || data.getBytes(StandardCharsets.UTF_8).length > 16 * 1024 * 1024) { call.reject("备份超过 16 MiB 限额。"); return; }
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE); intent.setType("application/json");
        intent.putExtra(Intent.EXTRA_TITLE, "简读-阅读数据.json");
        startActivityForResult(call, intent, "exported");
    }

    @ActivityCallback
    private void exported(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) { call.resolve(new JSObject().put("cancelled", true)); return; }
        getBridge().execute(() -> {
            try (OutputStream output = getContext().getContentResolver().openOutputStream(result.getData().getData(), "wt")) {
                if (output == null) throw new java.io.IOException("Unavailable destination");
                output.write(call.getString("data", "").getBytes(StandardCharsets.UTF_8)); output.flush(); call.resolve();
            } catch (Exception error) { call.reject("无法导出阅读数据，请检查目标目录。", error); }
        });
    }

    @PluginMethod
    public void fullscreen(PluginCall call) {
        boolean enabled = call.getBoolean("enabled", false);
        getActivity().runOnUiThread(() -> {
            WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(getActivity().getWindow(), getBridge().getWebView());
            if (enabled) { controller.hide(WindowInsetsCompat.Type.systemBars()); controller.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE); }
            else controller.show(WindowInsetsCompat.Type.systemBars());
            call.resolve();
        });
    }

    @Override
    protected void handleOnDestroy() {
        synchronized (sources) { for (Source source : sources.values()) if (source.stream != null) try { source.stream.close(); } catch (Exception ignored) {} sources.clear(); }
    }
}
