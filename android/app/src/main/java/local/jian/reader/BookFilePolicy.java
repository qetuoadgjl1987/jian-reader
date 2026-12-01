package local.jian.reader;

final class BookFilePolicy {
    static final int MAX_SELECTION = 100;
    static final int CHUNK_SIZE = 262144;
    static final long MAX_INPUT = 64L * 1024 * 1024;
    static boolean readAllowed(long expectedOffset, long offset, int length) {
        return offset >= 0 && offset == expectedOffset && offset <= MAX_INPUT && length >= 1 && length <= CHUNK_SIZE;
    }
}
