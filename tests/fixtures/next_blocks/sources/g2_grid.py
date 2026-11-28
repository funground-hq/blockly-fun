"""Grid: loops inside loops, and a function."""
import funground as f

step = 40


def dot(a, b):
    f.circle(a, b, 10)


def setup():
    f.size(400, 400)
    f.background("black")
    f.fill("gold")


def draw():
    for row in range(10):
        for col in range(10):
            dot(col * step, row * step)
            if col == row:
                f.fill("white")
    f.no_loop()


def key_pressed():
    f.background("black")


f.run()
