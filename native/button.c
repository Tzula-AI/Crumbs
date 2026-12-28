#include <stdbool.h>
#include <stddef.h>

typedef struct objc_object *id;
typedef struct objc_selector *SEL;
typedef struct { double x, y, width, height; } Rect;
typedef struct napi_env__ *napi_env;
typedef struct napi_value__ *napi_value;
typedef struct napi_callback_info__ *napi_callback_info;
typedef napi_value (*napi_callback)(napi_env, napi_callback_info);

extern id objc_getClass(const char *name);
extern SEL sel_registerName(const char *name);
extern void objc_msgSend(void);
#ifdef __x86_64__
extern void objc_msgSend_stret(void);
#endif

extern int napi_get_cb_info(napi_env, napi_callback_info, size_t *, napi_value *, napi_value *, void **);
extern int napi_get_buffer_info(napi_env, napi_value, void **, size_t *);
extern int napi_get_value_double(napi_env, napi_value, double *);
extern int napi_get_boolean(napi_env, bool, napi_value *);
extern int napi_set_named_property(napi_env, napi_value, const char *, napi_value);
extern int napi_create_function(napi_env, const char *, size_t, napi_callback, void *, napi_value *);

#define SEND(type, ...) ((type(*)(id, SEL, ##__VA_ARGS__))objc_msgSend)
enum { STYLE_CLEAR = 1, BELOW = -1, FLEXIBLE_MARGINS = 1 | 4 | 8 | 32 };

static bool responds(id object, const char *name) {
  return SEND(bool, SEL)(object, sel_registerName("respondsToSelector:"), sel_registerName(name));
}

static Rect bounds_of(id view) {
#ifdef __x86_64__
  Rect bounds;
  ((void (*)(Rect *, id, SEL))objc_msgSend_stret)(&bounds, view, sel_registerName("bounds"));
  return bounds;
#else
  return SEND(Rect)(view, sel_registerName("bounds"));
#endif
}

static bool stay_in_background(id view) {
  id window = view ? SEND(id)(view, sel_registerName("window")) : NULL;
  if (!window || !responds(window, "_setPreventsActivation:")) return false;
  SEND(void, bool)(window, sel_registerName("_setPreventsActivation:"), true);
  return true;
}

static bool add_round_glass(id container, double size, double shade) {
  id glass_class = objc_getClass("NSGlassEffectView");
  if (!glass_class || !container) return false;
  Rect around = bounds_of(container);
  Rect frame = { (around.width - size) / 2, (around.height - size) / 2, size, size };
  id glass = SEND(id, Rect)(SEND(id)(glass_class, sel_registerName("alloc")), sel_registerName("initWithFrame:"), frame);
  if (!glass || !responds(glass, "setCornerRadius:")) return false;
  SEND(void, double)(glass, sel_registerName("setCornerRadius:"), size / 2);
  if (responds(glass, "setStyle:")) SEND(void, long)(glass, sel_registerName("setStyle:"), STYLE_CLEAR);
  if (responds(glass, "setTintColor:")) {
    id tint = SEND(id, double, double)(objc_getClass("NSColor"), sel_registerName("colorWithWhite:alpha:"), 0.0, shade);
    SEND(void, id)(glass, sel_registerName("setTintColor:"), tint);
  }
  SEND(void, unsigned long)(glass, sel_registerName("setAutoresizingMask:"), FLEXIBLE_MARGINS);
  SEND(void, id, long, id)(container, sel_registerName("addSubview:positioned:relativeTo:"), glass, BELOW, NULL);
  SEND(void)(glass, sel_registerName("release"));
  return true;
}

static napi_value answer_with(napi_env env, bool value) {
  napi_value answer = NULL;
  napi_get_boolean(env, value, &answer);
  return answer;
}

static bool handle_in(napi_env env, napi_value buffer, id *view) {
  void *handle = NULL;
  size_t length = 0;
  if (napi_get_buffer_info(env, buffer, &handle, &length) || length < sizeof(id)) return false;
  *view = *(id *)handle;
  return true;
}

static napi_value prevent_activation(napi_env env, napi_callback_info info) {
  size_t count = 1;
  napi_value given[1];
  id view = NULL;
  bool is_done = !napi_get_cb_info(env, info, &count, given, NULL, NULL) && count == 1 && handle_in(env, given[0], &view) && stay_in_background(view);
  return answer_with(env, is_done);
}

static napi_value add_glass(napi_env env, napi_callback_info info) {
  size_t count = 3;
  napi_value given[3];
  id view = NULL;
  double size = 0, shade = 0;
  bool is_added = false;
  if (!napi_get_cb_info(env, info, &count, given, NULL, NULL) && count == 3
    && handle_in(env, given[0], &view)
    && !napi_get_value_double(env, given[1], &size) && !napi_get_value_double(env, given[2], &shade))
    is_added = add_round_glass(view, size, shade);
  return answer_with(env, is_added);
}

__attribute__((visibility("default"))) napi_value napi_register_module_v1(napi_env env, napi_value exports) {
  napi_value glass = NULL, activation = NULL;
  if (!napi_create_function(env, "addGlass", 8, add_glass, NULL, &glass)) napi_set_named_property(env, exports, "addGlass", glass);
  if (!napi_create_function(env, "preventActivation", 17, prevent_activation, NULL, &activation)) napi_set_named_property(env, exports, "preventActivation", activation);
  return exports;
}
